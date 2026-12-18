package edl

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"
)

func TestSharedFixtures(t *testing.T) {
	data, err := os.ReadFile("../../../../packages/edl/fixtures/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name     string
		Valid    bool
		Document json.RawMessage
	}
	if err = json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			doc, err := Validate(c.Document)
			if (err == nil) != c.Valid {
				t.Fatalf("expected valid=%v: %v", c.Valid, err)
			}
			if err == nil {
				serialized, err := Serialize(doc)
				if err != nil {
					t.Fatal(err)
				}
				if _, err = Deserialize(serialized); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
	canonical, err := os.ReadFile("../../../../packages/edl/schema/edl.schema.json")
	if err != nil || !bytes.Equal(canonical, Schema) {
		t.Fatal("generated schema is stale; run protocol:generate")
	}
}

func TestSerializeRejectsInvalidDocument(t *testing.T) {
	if _, err := Serialize(Edl{}); err == nil {
		t.Fatal("serialized an invalid EDL")
	}
}
func TestTrailingJSON(t *testing.T) {
	data, _ := os.ReadFile("../../../../packages/edl/fixtures/example.edl.json")
	if _, err := Validate(append(data, []byte("trailing")...)); err == nil {
		t.Fatal("accepted trailing JSON")
	}
}
