package workflow

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestArticleMatchBindsEveryShotToSuppliedImageEvidence(t *testing.T) {
	hash := strings.Repeat("a", 64)
	shots := []articleMatchShot{{SegmentID: "s1"}, {SegmentID: "s2"}}
	frames := []articleMatchFrame{{AssetID: "first"}, {AssetID: "second"}}
	raw := `{"result":{"matches":[{"segmentId":"s1","assetId":"second","reason":"Blue"},{"segmentId":"s2","assetId":"first","reason":"Red"}]},
	"evidence":{"frames":[{"assetId":"first","sourceMs":0.0,"sha256":"` + hash + `"},{"assetId":"second","sourceMs":0,"sha256":"` + hash + `"}]}}`
	if receipt, err := readArticleMatch(json.RawMessage(raw), shots, frames); err != nil || receipt.Result.Matches[0].AssetID != "second" {
		t.Fatal("valid image selection rejected", receipt, err)
	}
	for _, invalid := range []string{
		strings.Replace(raw, `"assetId":"second"`, `"assetId":"unknown"`, 1),
		strings.Replace(raw, `"segmentId":"s2"`, `"segmentId":"s1"`, 1),
		strings.Replace(raw, `"sourceMs":0.0`, `"sourceMs":1`, 1),
		strings.Replace(raw, `"reason":"Blue"`, `"reason":" "`, 1),
	} {
		if _, err := readArticleMatch(json.RawMessage(invalid), shots, frames); err == nil {
			t.Fatal("accepted invalid match", invalid)
		}
	}
}
