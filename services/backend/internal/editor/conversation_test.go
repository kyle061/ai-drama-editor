package editor

import "testing"

func TestConversationReadOnlyAndStrictReply(t *testing.T) {
	p := Project{ID: "prj_empty", Mode: "edit"}
	input := AssistantInput{AutoCut: true, Goal: "先解释怎么开始", DurationMS: 60000}
	context, err := ConversationContextFor(p, input)
	if err != nil || context.Input == "" {
		t.Fatal(err)
	}
	reply, result, err := PrepareConversation(p, input, "```json\n{\"message\":\"请先导入素材。\",\"proposal\":null}\n```")
	if err != nil || reply.Message == "" || result != nil {
		t.Fatal("read-only mutated", err)
	}
	for _, raw := range []string{`{"message":"","proposal":null}`, `{"message":"reply"}`, `{"message":"reply","proposal":null} trailing`, `{"message":"reply","proposal":null,"execute":true}`, `{"message":"reply","proposal":`} {
		if _, _, err := PrepareConversation(p, input, raw); err == nil {
			t.Fatalf("accepted incomplete reply %s", raw)
		}
	}
}
