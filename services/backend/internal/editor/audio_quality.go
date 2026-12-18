package editor

import (
	"bufio"
	"context"
	endian "encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"math"
	"os/exec"
	"strconv"
	"strings"
)

// Audio measurements describe decoded samples, never an automatic repair.
type AudioQuality struct {
	SampleRate           int      `json:"sampleRate"`
	Channels             int      `json:"channels"`
	DurationMS           float64  `json:"durationMs"`
	StartMS              float64  `json:"startMs"`
	PeakDBFS             *float64 `json:"peakDbfs"`
	RMSDBFS              *float64 `json:"rmsDbfs"`
	IntegratedLUFS       *float64 `json:"integratedLufs"`
	TruePeakDBTP         *float64 `json:"truePeakDbtp"`
	Samples              int64    `json:"samples"`
	NearFullScaleSamples int64    `json:"nearFullScaleSamples"`
	Silent               bool     `json:"silent"`
}

type audioRange struct{ start, end float64 }
type audioScan struct {
	AudioQuality
	ranges        []audioRange
	truncated     bool
	firstSignalMS *float64
	mixLevels     []mixLevelRange
}

const openingQuietAmplitude = 0.00316227766 // −50 dBFS

func decibels(amplitude float64) *float64 {
	if amplitude <= 0 {
		return nil
	}
	value := math.Round(20*math.Log10(amplitude)*100) / 100
	return &value
}

// Keep channel count/rate: downmixing or resampling would change peak evidence.
func scanAudioPCM(ctx context.Context, source io.Reader, rate, channels int) (audioScan, error) {
	result := audioScan{AudioQuality: AudioQuality{SampleRate: rate, Channels: channels}}
	if rate < 8000 || rate > 384000 || channels < 1 || channels > 32 {
		return result, errors.New("音频采样率或声道数不受支持")
	}
	frameBytes := channels * 4
	buffer := make([]byte, frameBytes*4096)
	runs := make([]int, channels)
	var frame, active int64
	active = -1
	var peak, sum float64
	windowFrames := int64(rate / 4)
	nextWindow := windowFrames
	var previousEnergy float64
	add := func(start, end int64) {
		s, e := float64(start)*1000/float64(rate), float64(end)*1000/float64(rate)
		if len(result.ranges) > 0 && s-result.ranges[len(result.ranges)-1].end <= 100 {
			result.ranges[len(result.ranges)-1].end = e
		} else if len(result.ranges) < 100 {
			result.ranges = append(result.ranges, audioRange{s, e})
		} else {
			result.truncated = true
		}
	}
	for {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		n, readErr := io.ReadFull(source, buffer)
		if n%frameBytes != 0 {
			return result, errors.New("解码音频帧不完整")
		}
		for offset := 0; offset < n; offset += frameBytes {
			qualified := false
			for channel := 0; channel < channels; channel++ {
				position := offset + channel*4
				value := math.Abs(float64(math.Float32frombits(endian.LittleEndian.Uint32(buffer[position : position+4]))))
				if math.IsNaN(value) || math.IsInf(value, 0) {
					return result, errors.New("解码音频包含无效样本")
				}
				if result.firstSignalMS == nil && value > openingQuietAmplitude {
					at := float64(frame) * 1000 / float64(rate)
					result.firstSignalMS = &at
				}
				peak = math.Max(peak, value)
				sum += value * value
				result.Samples++
				if value >= 0.999 {
					result.NearFullScaleSamples++
					runs[channel]++
				} else {
					runs[channel] = 0
				}
				qualified = qualified || runs[channel] >= 3
			}
			if qualified && active < 0 {
				active = frame - 2
			}
			if !qualified && active >= 0 {
				add(active, frame)
				active = -1
			}
			frame++
			if frame == nextWindow {
				start := float64(frame-windowFrames) * 1000 / float64(rate)
				end := float64(frame) * 1000 / float64(rate)
				energy := (sum - previousEnergy) / float64(windowFrames*int64(channels))
				result.mixLevels = appendMixWindow(result.mixLevels, start, end, energy)
				previousEnergy = sum
				nextWindow += windowFrames
			}
		}
		if readErr == io.EOF || readErr == io.ErrUnexpectedEOF {
			break
		}
		if readErr != nil {
			return result, readErr
		}
	}
	if active >= 0 {
		add(active, frame)
	}
	if result.Samples == 0 {
		return result, errors.New("音轨没有可解码样本")
	}
	result.DurationMS = float64(frame) * 1000 / float64(rate)
	result.PeakDBFS = decibels(peak)
	result.RMSDBFS = decibels(math.Sqrt(sum / float64(result.Samples)))
	result.Silent = peak <= 0.00001
	return result, nil
}

type loudnessReading struct {
	integrated, truePeak, rangeLU *float64
	err                           error
}

func readLoudness(source io.Reader) loudnessReading {
	var result loudnessReading
	scanner := bufio.NewScanner(source)
	scanner.Buffer(make([]byte, 4096), 256<<10)
	for scanner.Scan() {
		fields := strings.Fields(strings.TrimSpace(scanner.Text()))
		if len(fields) != 3 {
			continue
		}
		value, err := strconv.ParseFloat(fields[1], 64)
		if err != nil || math.IsInf(value, 0) || math.IsNaN(value) {
			continue
		}
		if fields[0] == "I:" && fields[2] == "LUFS" && value > -70 {
			copy := value
			result.integrated = &copy
		}
		if fields[0] == "Peak:" && fields[2] == "dBFS" {
			copy := value
			result.truePeak = &copy
		}
		if fields[0] == "LRA:" && fields[2] == "LU" && value >= 0 {
			copy := value
			result.rangeLU = &copy
		}
	}
	result.err = scanner.Err()
	return result
}

func inspectAudio(ctx context.Context, file string) (audioScan, error) {
	var result audioScan
	data, err := run(ctx, "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels,start_time", "-of", "json", file)
	if err != nil {
		return result, errors.New("音轨元数据无法读取")
	}
	var metadata struct {
		Streams []struct {
			SampleRate string `json:"sample_rate"`
			Channels   int    `json:"channels"`
			StartTime  string `json:"start_time"`
		} `json:"streams"`
	}
	if json.Unmarshal(data, &metadata) != nil || len(metadata.Streams) != 1 {
		return result, errors.New("音轨元数据无效")
	}
	rate, err := strconv.Atoi(metadata.Streams[0].SampleRate)
	channels := metadata.Streams[0].Channels
	if err != nil || rate < 8000 || rate > 384000 || channels < 1 || channels > 32 {
		return result, errors.New("音频采样率或声道数不受支持")
	}
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "info", "-xerror", "-i", file, "-map", "0:a:0", "-vn", "-af", "ebur128=peak=true", "-c:a", "pcm_f32le", "-f", "f32le", "pipe:1")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return result, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return result, err
	}
	if cmd.Start() != nil {
		return result, errors.New("无法启动音频质量检查")
	}
	readings := make(chan loudnessReading, 1)
	go func() {
		reading := readLoudness(stderr)
		if reading.err != nil {
			_ = cmd.Process.Kill()
		}
		readings <- reading
	}()
	result, scanErr := scanAudioPCM(ctx, stdout, rate, channels)
	if scanErr != nil {
		_ = cmd.Process.Kill()
	}
	loudness := <-readings
	if loudness.err != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		return result, ctx.Err()
	}
	if scanErr != nil || waitErr != nil || loudness.err != nil {
		return result, errors.New("音频完整解码或电平测量失败，未生成通过结论")
	}
	result.IntegratedLUFS, result.TruePeakDBTP = loudness.integrated, loudness.truePeak
	start, err := strconv.ParseFloat(metadata.Streams[0].StartTime, 64)
	if err != nil || math.IsNaN(start) || math.IsInf(start, 0) {
		return result, errors.New("音轨起始时间无效，无法定位问题")
	}
	result.StartMS = start * 1000
	return result, nil
}
