package editor

import (
	"maps"
	"reflect"
)

// CurrentArticleAssembly identifies the saved assembly at the current timeline.
// Undo and redo already record their full before and after states. Rewind the
// audit trail only after such a restore and match the complete restored edit.
func CurrentArticleAssembly(p Project) (ArticleExportSource, *History) {
	missing := ArticleExportSource{}
	if len(p.History) == 0 {
		return missing, nil
	}
	last := &p.History[len(p.History)-1]
	if source, _ := articleAssemblyRecord(last); source.TaskID != "" {
		return source, last
	}
	if len(last.Operations) != 1 || !historyRestore(last.Operations[0].Type) {
		return missing, nil
	}
	clips, cues := historyItems(p.Clips, clipIdentity), historyItems(p.Cues, cueIdentity)
	currentClips, currentCues := maps.Clone(clips), maps.Clone(cues)
	for i := len(p.History) - 1; i >= 0; i-- {
		entry := &p.History[i]
		if len(entry.Operations) == 0 {
			break
		}
		if source, _ := articleAssemblyRecord(entry); source.TaskID != "" &&
			reflect.DeepEqual(currentClips, clips) && reflect.DeepEqual(currentCues, cues) {
			return source, entry
		}
		for j := len(entry.Operations) - 1; j >= 0; j-- {
			record := entry.Operations[j]
			// Profile changes lack a before/after profile in older audit
			// records. A matching clip and cue set alone cannot prove these.
			if record.ProjectID != p.ID || record.Type == "update" || record.Type == "profile" || record.Type == "restore-edl" {
				return missing, nil
			}
			if historyRestore(record.Type) && (len(record.After.Clips) != len(clips) || len(record.After.Cues) != len(cues)) {
				return missing, nil
			}
			if !rewindHistoryItems(clips, record.Before.Clips, record.After.Clips, clipIdentity) ||
				!rewindHistoryItems(cues, record.Before.Cues, record.After.Cues, cueIdentity) {
				return missing, nil
			}
		}
	}
	return missing, nil
}

func historyRestore(operation string) bool {
	return operation == "undo" || operation == "redo"
}

func clipIdentity(clip Clip) string { return clip.ID }
func cueIdentity(cue Cue) string    { return cue.ID }

func historyItems[T any](items []T, identity func(T) string) map[string]T {
	result := make(map[string]T, len(items))
	for _, item := range items {
		result[identity(item)] = item
	}
	return result
}

func rewindHistoryItems[T any](current map[string]T, before, after []T, identity func(T) string) bool {
	for _, item := range after {
		key := identity(item)
		if have, found := current[key]; !found || !reflect.DeepEqual(have, item) {
			return false
		}
		delete(current, key)
	}
	for _, item := range before {
		key := identity(item)
		if _, found := current[key]; found {
			return false
		}
		current[key] = item
	}
	return true
}
