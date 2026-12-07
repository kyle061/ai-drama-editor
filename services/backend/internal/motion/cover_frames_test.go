package motion

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"math"
	"testing"
)

func TestCoverFrameDropsBlackFramesAndKeepsAUsableGraphic(t *testing.T) {
	detector, err := coverFaceDetector()
	if err != nil {
		t.Fatal(err)
	}
	input := CoverFrameRequest{Width: 720, Height: 1280, FPS: 24, Fit: "cover"}
	pixels := image.NewGray(image.Rect(0, 0, 320, 180))
	var jpegBytes bytes.Buffer
	if err := jpeg.Encode(&jpegBytes, pixels, nil); err != nil {
		t.Fatal(err)
	}
	if _, ok := scoreCoverFrame(detector, input, 1.5, jpegBytes.Bytes()); ok {
		t.Fatal("black frame is not a valid cover")
	}
	for y := 0; y < 180; y++ {
		for x := 0; x < 320; x++ {
			pixels.SetGray(x, y, color.Gray{Y: uint8(45 + 140*((x/30+y/30)%2))})
		}
	}
	jpegBytes.Reset()
	if err := jpeg.Encode(&jpegBytes, pixels, nil); err != nil {
		t.Fatal(err)
	}
	frame, ok := scoreCoverFrame(detector, input, 1.5, jpegBytes.Bytes())
	if !ok || frame.Person || frame.X != .5 || frame.Y != .5 || frame.AtSec != 1.5 {
		t.Fatal("graphic should be available without a face or reframing")
	}
}

func TestCoverAnchorCentersTheFaceWithinSourceEdges(t *testing.T) {
	const width, target, center = 1600.0, 720.0, 1080.0
	anchor := coverAnchor(center, width, target, .5)
	if projected := center - (width-target)*anchor; math.Abs(projected-target/2) > .01 {
		t.Fatalf("projected face center was %.2f", projected)
	}
	if coverAnchor(10, width, target, .5) != 0 || coverAnchor(1590, width, target, .5) != 1 ||
		coverAnchor(target/2, target, target, .5) != .5 {
		t.Fatal("cropping panned outside the image")
	}
}
