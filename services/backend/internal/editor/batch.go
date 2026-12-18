package editor

// Restricted MEP ops conversion. This is NOT an MEP collaboration-directory
// host, nor an arbitrary MotionGit page runtime. No files or scripts execute.
import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"strings"
)

var batchID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,100}$`)

func batchRevision(p Project) string {
	b, _ := json.Marshal(p)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}
func BatchContext(p Project) map[string]any {
	assets := []map[string]any{}
	clips := []map[string]any{}
	for _, a := range p.Assets {
		assets = append(assets, map[string]any{"src": "asset://" + a.ID, "name": a.Name, "kind": a.Kind, "duration": a.DurationMS / 1000, "status": a.Status})
	}
	for _, c := range p.Clips {
		clips = append(clips, map[string]any{"videoLayer": c.VideoLayer, "box": c.Box, "id": c.ID, "src": "asset://" + c.AssetID, "track": c.Track, "at": c.TimelineInMS / 1000, "time": [2]float64{c.SourceInMS / 1000, c.SourceOutMS / 1000}, "volume": c.Volume, "locked": c.Locked, "mustKeep": c.MustKeep})
	}
	context := map[string]any{"format": "ai-auto-studio/batch-context@1", "base": batchRevision(p), "projectId": p.ID, "units": "seconds", "ops": []string{"cut", "move", "remove", "set:at", "set:time", "set:volume", "add"}, "limits": map[string]any{"operations": 100, "volume": 2, "track": "existing media track only", "src": "registered asset:// only", "approval": "required; entire batch, one undo", "compatibility": "restricted MEP ops import, not MEP 1 host or .motion runtime"}, "assets": assets, "clips": clips, "request": map[string]any{"base": batchRevision(p), "ops": []any{}}}
	if VideoLayersEnabled() {
		tracks := []map[string]any{}
		for i, layer := range mepLayers(p) {
			tracks = append(tracks, map[string]any{"track": i, "videoLayer": layer, "name": fmt.Sprintf("V%d", layer+1)})
		}
		context["videoTracks"] = tracks
		context["ops"] = []string{"cut", "move", "move:track", "remove", "set:at", "set:time", "set:volume", "set:box", "add"}
		context["layoutLimits"] = map[string]any{"maxVideoLayers": 4, "box": "canvas pixels x/y/w/h; null=full frame; no rotation", "track": "current videoTracks index (0 top); top creates new top layer; bottom unsupported"}
	}
	return context
}
func strictJSON(raw []byte, out any) error {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(out); err != nil {
		return err
	}
	var extra any
	if d.Decode(&extra) != io.EOF {
		return errors.New("JSON有多余内容")
	}
	return nil
}

type batchOperation struct {
	Op     string          `json:"op"`
	Clip   json.RawMessage `json:"clip"`
	At     *float64        `json:"at,omitempty"`
	Field  string          `json:"field,omitempty"`
	Value  json.RawMessage `json:"value,omitempty"`
	Ripple *bool           `json:"ripple,omitempty"`
	Track  json.RawMessage `json:"track,omitempty"`
}

func batchSeconds(v float64) (float64, error) {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 18000 {
		return 0, errors.New("时间需为0～18000秒")
	}
	return math.Round(v * 1000), nil
}
func batchTimePair(raw json.RawMessage) ([2]float64, error) {
	var rows []json.RawMessage
	result := [2]float64{}
	if json.Unmarshal(raw, &rows) != nil || len(rows) != 2 {
		return result, errors.New("源范围需为两个有效秒数")
	}
	for i, row := range rows {
		if string(row) == "null" || json.Unmarshal(row, &result[i]) != nil {
			return result, errors.New("源范围不接受null或非数字")
		}
	}
	return result, nil
}
func batchClipID(raw json.RawMessage) (string, error) {
	var value string
	if json.Unmarshal(raw, &value) != nil || !batchID.MatchString(value) {
		return "", errors.New("片段ID无效")
	}
	return value, nil
}
func batchCommand(p Project, raw json.RawMessage, sequence int, requestHash string) (Command, error) {
	var op batchOperation
	if strictJSON(raw, &op) != nil {
		return Command{}, errors.New("操作字段无效；仅支持基础MEP ops，不支持代码、轨道或文件指令")
	}
	off := false
	cmd := Command{Ripple: &off}
	if op.Op == "add" {
		if op.At != nil || op.Field != "" || len(op.Value) != 0 || op.Ripple != nil {
			return cmd, errors.New("add存在不支持的字段")
		}
		var value struct {
			ID     string          `json:"id"`
			Src    string          `json:"src"`
			At     *float64        `json:"at"`
			Time   json.RawMessage `json:"time"`
			Volume *float64        `json:"volume,omitempty"`
			Box    json.RawMessage `json:"box,omitempty"`
		}
		if strictJSON(op.Clip, &value) != nil || !strings.HasPrefix(value.Src, "asset://") || value.At == nil || len(value.Time) == 0 {
			return cmd, errors.New("add需工程已登记asset://素材、at和time；不接受文件路径或页面")
		}
		if value.ID == "" {
			value.ID = fmt.Sprintf("batch_%s_%d", requestHash[:16], sequence)
		}
		if !batchID.MatchString(value.ID) {
			return cmd, errors.New("新增片段ID无效")
		}
		for _, c := range p.Clips {
			if c.ID == value.ID {
				return cmd, errors.New("新增片段ID已存在")
			}
		}
		var asset *Asset
		for i := range p.Assets {
			if "asset://"+p.Assets[i].ID == value.Src {
				asset = &p.Assets[i]
				break
			}
		}
		if asset == nil || asset.Status != "ready" || asset.Kind == "subtitle" {
			return cmd, errors.New("新增片段需可用的本工程媒体素材")
		}
		at, err := batchSeconds(*value.At)
		if err != nil {
			return cmd, err
		}
		pair, err := batchTimePair(value.Time)
		if err != nil {
			return cmd, err
		}
		start, err := batchSeconds(pair[0])
		if err != nil {
			return cmd, err
		}
		end, err := batchSeconds(pair[1])
		if err != nil {
			return cmd, err
		}
		volume := 1.
		if value.Volume != nil {
			volume = *value.Volume
		}
		if volume < 0 || volume > 2 {
			return cmd, errors.New("当前引擎音量上限200%")
		}
		track := "video"
		if asset.Kind == "audio" {
			track = "audio"
		}
		audio := "none"
		if asset.HasAudio {
			audio = "native"
		}
		cmd.Type = "addClip"
		cmd.Clip = &Clip{ID: value.ID, AssetID: asset.ID, Track: track, TimelineInMS: at, SourceInMS: start, SourceOutMS: end, Volume: volume, CropX: .5, CropY: .5, AudioStatus: audio}
		if len(op.Track) != 0 {
			if asset.Kind == "audio" {
				return cmd, errors.New("声音片段不支持画面轨道")
			}
			layer, err := mepLayer(p, op.Track)
			if err != nil {
				return cmd, err
			}
			cmd.Clip.VideoLayer = layer
		}
		if len(value.Box) != 0 {
			if !VideoLayersEnabled() {
				return cmd, errors.New("画面布局指令尚未启用")
			}
			box, err := decodeVideoBox(value.Box)
			if err != nil {
				return cmd, err
			}
			cmd.Clip.Box = box
		}
		return cmd, nil
	}
	clipID, err := batchClipID(op.Clip)
	if err != nil {
		return cmd, err
	}
	cmd.ClipID = clipID
	idx, err := index(&p, clipID)
	if err != nil {
		return cmd, err
	}
	if p.Clips[idx].MustKeep && (op.Op == "cut" || op.Op == "remove" || op.Op == "set" && op.Field == "time") {
		return cmd, errors.New("必留片段需完整保留，请先人工调整必留状态")
	}
	switch op.Op {
	case "cut", "move":
		if op.At == nil || op.Field != "" || len(op.Value) != 0 || op.Ripple != nil || op.Op == "cut" && len(op.Track) != 0 {
			return cmd, errors.New("cut/move只接受clip和at")
		}
		at, err := batchSeconds(*op.At)
		if err != nil {
			return cmd, err
		}
		if op.Op == "move" {
			if len(op.Track) != 0 {
				if p.Clips[idx].Track != "video" {
					return cmd, errors.New("声音片段不支持画面轨道")
				}
				layer, err := mepLayer(p, op.Track)
				if err != nil {
					return cmd, err
				}
				cmd.VideoLayer = &layer
			}
			cmd.Type = "move"
			cmd.TimelineInMS = &at
			return cmd, nil
		}
		cmd.Type = "split"
		cmd.AtMS = &at
		for n := 1; n <= 1000; n++ {
			candidate := fmt.Sprintf("%s-cut%d", clipID, n)
			if !batchID.MatchString(candidate) {
				return cmd, errors.New("原片段ID过长，无法生成稳定右段ID")
			}
			if _, err = index(&p, candidate); err != nil {
				cmd.RightID = candidate
				return cmd, nil
			}
		}
		return cmd, errors.New("分割ID已达上限")
	case "remove":
		if op.At != nil || op.Field != "" || len(op.Value) != 0 || len(op.Track) != 0 {
			return cmd, errors.New("remove只接受clip和ripple")
		}
		cmd.Type = "delete"
		if op.Ripple != nil {
			cmd.Ripple = op.Ripple
		}
		return cmd, nil
	case "set":
		if op.At != nil || op.Ripple != nil || len(op.Value) == 0 || len(op.Track) != 0 {
			return cmd, errors.New("set只接受clip、field和value")
		}
		switch op.Field {
		case "box":
			if !VideoLayersEnabled() {
				return cmd, errors.New("画面布局指令尚未启用")
			}
			if _, err := decodeVideoBox(op.Value); err != nil {
				return cmd, err
			}
			cmd.Type = "setVideoLayout"
			cmd.Box = op.Value
			return cmd, nil

		case "at", "volume":
			var number float64
			if string(op.Value) == "null" || json.Unmarshal(op.Value, &number) != nil {
				return cmd, errors.New("set数值无效")
			}
			if op.Field == "at" {
				ms, err := batchSeconds(number)
				if err != nil {
					return cmd, err
				}
				cmd.Type = "move"
				cmd.TimelineInMS = &ms
			} else {
				cmd.Type = "setVolume"
				cmd.Volume = &number
			}
			return cmd, nil
		case "time":
			pair, err := batchTimePair(op.Value)
			if err != nil {
				return cmd, errors.New("源范围需为[入点,出点]秒")
			}
			a, err := batchSeconds(pair[0])
			if err != nil {
				return cmd, err
			}
			b, err := batchSeconds(pair[1])
			if err != nil {
				return cmd, err
			}
			cmd.Type = "trim"
			cmd.SourceInMS = &a
			cmd.SourceOutMS = &b
			return cmd, nil
		}
	}
	return cmd, errors.New("不支持该MEP操作或字段；整批未应用")
}

func PrepareBatch(p Project, raw json.RawMessage) (CommandResult, error) {
	var request struct {
		Base string            `json:"base"`
		Ops  []json.RawMessage `json:"ops"`
	}
	if len(raw) > 2<<20 || strictJSON(raw, &request) != nil || len(request.Ops) < 1 || len(request.Ops) > 100 {
		return CommandResult{}, errors.New("批量编辑需完整JSON {base,ops}，1～100项且不超过2MB；不接受MEP密钥/文件单封装")
	}
	if request.Base != batchRevision(p) {
		return CommandResult{}, errors.New("工程版本已变化，请重新复制上下文并生成批量指令")
	}
	hash := sha256.Sum256(raw)
	digest := hex.EncodeToString(hash[:])
	return applyCompiled(p, len(request.Ops), func(current Project, i int) (Command, error) {
		cmd, err := batchCommand(current, request.Ops[i], i+1, digest)
		if err != nil {
			return cmd, fmt.Errorf("第%d项：%w", i+1, err)
		}
		return cmd, nil
	})
}
