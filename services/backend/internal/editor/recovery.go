package editor

import (
	"encoding/json"
	"fmt"
)

// Decode only the fields we change; retain provider receipts and future plan
// metadata byte-for-byte through the Project's existing unknown-field support.
func objects(data json.RawMessage) ([]map[string]json.RawMessage, error) {
	var values []map[string]json.RawMessage
	if len(data) == 0 {
		return values, nil
	}
	err := json.Unmarshal(data, &values)
	for _, value := range values {
		if value == nil {
			return nil, fmt.Errorf("无效的历史方案")
		}
	}
	return values, err
}

func preserveRemoteEffects(current Project, next *Project) error {
	for _, key := range []string{"generationTasks", "deliverables"} {
		if value, ok := current.Extra[key]; ok {
			next.Extra[key] = append(json.RawMessage(nil), value...)
		} else {
			delete(next.Extra, key)
		}
	}
	for _, asset := range current.Assets {
		if asset.Origin != "generated" {
			continue
		}
		found := false
		for _, existing := range next.Assets {
			if existing.ID == asset.ID {
				found = true
				break
			}
		}
		if !found {
			copy := asset
			copy.Fingerprint = append(json.RawMessage(nil), asset.Fingerprint...)
			next.Assets = append(next.Assets, copy)
		}
	}
	plans, err := objects(current.Extra["plans"])
	if err != nil {
		return err
	}
	spent := map[string]float64{}
	for _, plan := range plans {
		var id string
		var cost float64
		if err = json.Unmarshal(plan["id"], &id); err != nil {
			return err
		}
		if value, ok := plan["budgetSpent"]; ok {
			if err = json.Unmarshal(value, &cost); err != nil || cost < 0 {
				return fmt.Errorf("无效的历史费用记录")
			}
		}
		spent[id] = cost
	}
	restored, err := objects(next.Extra["plans"])
	if err != nil {
		return err
	}
	for _, plan := range restored {
		var id string
		var cost float64
		if err = json.Unmarshal(plan["id"], &id); err != nil {
			return err
		}
		if value, ok := plan["budgetSpent"]; ok {
			if err = json.Unmarshal(value, &cost); err != nil || cost < 0 {
				return fmt.Errorf("无效的历史费用记录")
			}
		}
		if spent[id] > cost {
			cost = spent[id]
		}
		plan["budgetSpent"], err = json.Marshal(cost)
		if err != nil {
			return err
		}
	}
	if len(next.Extra["plans"]) > 0 {
		next.Extra["plans"], err = json.Marshal(restored)
	}
	return err
}

func invalidateRecoveredPlan(p *Project) error {
	var active string
	if value, ok := p.Extra["activePlanId"]; ok {
		if err := json.Unmarshal(value, &active); err != nil {
			return err
		}
	}
	plans, err := objects(p.Extra["plans"])
	if err != nil {
		return err
	}
	for _, plan := range plans {
		var id string
		if err = json.Unmarshal(plan["id"], &id); err != nil {
			return err
		}
		if active == "" || id != active {
			continue
		}
		plan["invalidated"] = json.RawMessage("true")
		steps, err := objects(plan["steps"])
		if err != nil {
			return err
		}
		for _, step := range steps {
			if string(step["status"]) == `"pending"` {
				step["status"] = json.RawMessage(`"invalidated"`)
			}
		}
		plan["steps"], err = json.Marshal(steps)
		if err != nil {
			return err
		}
	}
	if len(p.Extra["plans"]) > 0 {
		p.Extra["plans"], err = json.Marshal(plans)
		if err != nil {
			return err
		}
	}
	if value, ok := p.Extra["execution"]; ok {
		var execution map[string]json.RawMessage
		if err = json.Unmarshal(value, &execution); err != nil || execution == nil {
			return fmt.Errorf("无效的执行状态")
		}
		execution["phase"] = json.RawMessage(`"idle"`)
		p.Extra["execution"], err = json.Marshal(execution)
	}
	return err
}
