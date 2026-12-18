package editor

// An execution is the temporary, approved OperationPreview being applied to a
// detached snapshot. It is not a task queue or a writable Project Store. Only
// the existing coordinator may publish its final receipt through confirm.
import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"reflect"
	"sync"
	"time"
)

type ExecutionView struct {
	ID        string        `json:"id"`
	ProjectID string        `json:"projectId"`
	Version   int64         `json:"version"`
	State     string        `json:"state"`
	Cursor    int           `json:"cursor"`
	Total     int           `json:"total"`
	Timeline  State         `json:"timeline"`
	Last      *AtomicRecord `json:"last,omitempty"`
	Error     string        `json:"error,omitempty"`
}
type approvedExecution struct {
	view       ExecutionView
	current    Project
	expected   State
	operations []AtomicRecord
	commands   []Command
	completed  []AtomicRecord
	expires    time.Time
	contract   [32]byte
}
type ExecutionRunner struct {
	mu      sync.Mutex
	entries map[string]*approvedExecution
}

func NewExecutionRunner() *ExecutionRunner {
	return &ExecutionRunner{entries: map[string]*approvedExecution{}}
}

func executionCommands(p, expected Project, ops []AtomicRecord) ([]Command, error) {
	if len(ops) == 0 || len(ops) > 1000 || p.ID != expected.ID || !reflect.DeepEqual(p.Assets, expected.Assets) {
		return nil, errors.New("此预览不支持逐项执行，请使用整体确认")
	}
	if _, err := protocol(p); err != nil {
		return nil, err
	}
	if _, err := protocol(expected); err != nil {
		return nil, err
	}
	allowed := map[string]bool{"split": true, "trim": true, "move": true, "delete": true, "addClip": true, "setVolume": true, "setAudioFades": true, "setCrop": true, "setVideoLayout": true, "setLock": true, "setTransition": true, "clearAudio": true, "attachImportedAudio": true, "addCue": true, "updateCue": true, "deleteCue": true}
	commands := make([]Command, len(ops))
	ids := map[string]bool{}
	for i, op := range ops {
		if op.ID == "" || ids[op.ID] || op.ProjectID != p.ID || op.BaseRevision != p.Revision || !allowed[op.Type] || strictJSON(op.Parameters, &commands[i]) != nil || commands[i].Type != op.Type || commandTarget(commands[i]) != op.TargetID {
			return nil, errors.New("预览包含无法执行的原子操作")
		}
		ids[op.ID] = true
	}
	return commands, nil
}
func CanExecute(p, expected Project, ops []AtomicRecord) bool {
	_, err := executionCommands(p, expected, ops)
	return err == nil
}
func (r *ExecutionRunner) prune() {
	for id, v := range r.entries {
		if !time.Now().Before(v.expires) {
			delete(r.entries, id)
		}
	}
}
func (r *ExecutionRunner) Begin(id string, p, expected Project, ops []AtomicRecord, expires time.Time) (ExecutionView, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.prune()
	contractBytes, err := json.Marshal(struct {
		Source     Project
		Expected   Project
		Operations []AtomicRecord
	}{p, expected, ops})
	if err != nil {
		return ExecutionView{}, err
	}
	contract := sha256.Sum256(contractBytes)
	if old := r.entries[id]; old != nil {
		if old.view.ProjectID != p.ID || old.contract != contract {
			return ExecutionView{}, errors.New("执行不属于当前工程或批准方案已变化")
		}
		return copyExecutionView(old.view)
	}
	if id == "" || len(id) > 200 || len(r.entries) >= 20 || !time.Now().Before(expires) || expires.After(time.Now().Add(11*time.Minute)) {
		return ExecutionView{}, errors.New("操作预览已过期或暂存执行已满")
	}
	for _, v := range r.entries {
		if v.view.ProjectID == p.ID {
			return ExecutionView{}, errors.New("工程已有待完成的暂存执行")
		}
	}
	commands, err := executionCommands(p, expected, ops)
	if err != nil {
		return ExecutionView{}, err
	}
	current, err := clone(p)
	if err != nil {
		return ExecutionView{}, err
	}
	// Own immutable copies; callers cannot change the approved contract.
	raw, err := json.Marshal(ops)
	if err != nil {
		return ExecutionView{}, err
	}
	var approved []AtomicRecord
	if err = json.Unmarshal(raw, &approved); err != nil {
		return ExecutionView{}, err
	}
	final, err := clone(expected)
	if err != nil {
		return ExecutionView{}, err
	}
	v := ExecutionView{ID: id, ProjectID: p.ID, Version: 1, State: "running", Total: len(ops), Timeline: State{current.Clips, current.Cues}}
	r.entries[id] = &approvedExecution{view: v, current: current, expected: State{final.Clips, final.Cues}, operations: approved, commands: commands, completed: []AtomicRecord{}, expires: expires, contract: contract}
	return copyExecutionView(v)
}
func copyExecutionView(v ExecutionView) (ExecutionView, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return ExecutionView{}, err
	}
	var out ExecutionView
	err = json.Unmarshal(b, &out)
	return out, err
}
func (r *ExecutionRunner) View(id, projectID string) (ExecutionView, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.prune()
	v := r.entries[id]
	if v == nil || v.view.ProjectID != projectID {
		return ExecutionView{}, errors.New("暂存执行不存在或已过期，请重新预览")
	}
	return copyExecutionView(v.view)
}
func (r *ExecutionRunner) Control(id, projectID string, version int64, action string) (ExecutionView, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.prune()
	v := r.entries[id]
	if v == nil || v.view.ProjectID != projectID {
		return ExecutionView{}, errors.New("暂存执行不存在或已过期，请重新预览")
	}
	if version != v.view.Version {
		return ExecutionView{}, errors.New("执行进度已变化，请重新读取进度；未重放操作")
	}
	switch action {
	case "pause":
		if v.view.State != "running" {
			return ExecutionView{}, errors.New("当前执行不能暂停")
		}
		v.view.State = "paused"
	case "resume":
		if v.view.State != "paused" {
			return ExecutionView{}, errors.New("当前执行不能继续")
		}
		v.view.State = "running"
	case "cancel", "takeover":
		v.view.State = "cancelled"
		// The source Project has never been saved. Discard all intermediate edits.
	case "advance":
		if v.view.State != "running" || v.view.Cursor >= len(v.commands) {
			return ExecutionView{}, errors.New("执行未运行，不能推进步骤")
		}
		next, err := clone(v.current)
		if err != nil {
			return ExecutionView{}, err
		}
		op := v.operations[v.view.Cursor]
		var receipt AtomicRecord
		if err = apply(&next, v.commands[v.view.Cursor]); err == nil {
			before, after := affected(State{v.current.Clips, v.current.Cues}, State{next.Clips, next.Cues})
			if !reflect.DeepEqual(before, op.Before) || !reflect.DeepEqual(after, op.After) {
				err = errors.New("实际操作结果与批准的预览不一致，未提交工程")
			}
			params, marshalErr := json.Marshal(v.commands[v.view.Cursor])
			if marshalErr != nil {
				err = marshalErr
			}
			receipt = AtomicRecord{op.ID, op.Type, v.current.ID, v.current.Revision, commandTarget(v.commands[v.view.Cursor]), params, before, after}
		}
		if err == nil && v.view.Cursor+1 == len(v.commands) {
			if !reflect.DeepEqual(State{next.Clips, next.Cues}, v.expected) {
				err = errors.New("最终时间线与批准预览不一致")
			} else {
				_, err = protocol(next)
			}
		}
		if err != nil {
			v.view.State = "failed"
			v.view.Error = err.Error()
			break
		}
		v.current = next
		v.completed = append(v.completed, receipt)
		v.view.Last = &v.completed[len(v.completed)-1]
		v.view.Cursor++
		v.view.Timeline = State{next.Clips, next.Cues}
		if v.view.Cursor == len(v.commands) {
			v.view.State = "ready"
		}
	default:
		return ExecutionView{}, errors.New("不支持的执行控制")
	}
	v.view.Version++
	return copyExecutionView(v.view)
}
func (r *ExecutionRunner) Result(id, projectID string) (CommandResult, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.prune()
	v := r.entries[id]
	if v == nil || v.view.ProjectID != projectID || v.view.State != "ready" {
		return CommandResult{}, errors.New("逐项执行尚未完成，不能保存工程")
	}
	p, err := clone(v.current)
	if err != nil {
		return CommandResult{}, err
	}
	b, err := json.Marshal(v.completed)
	if err != nil {
		return CommandResult{}, err
	}
	var records []AtomicRecord
	if err = json.Unmarshal(b, &records); err != nil {
		return CommandResult{}, err
	}
	return CommandResult{p, records}, nil
}
func (r *ExecutionRunner) Discard(id, projectID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if v := r.entries[id]; v != nil && v.view.ProjectID == projectID {
		delete(r.entries, id)
	}
}
