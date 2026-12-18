package cache

import (
	"sync"
	"time"
)

type entry[T any] struct {
	value     T
	expiresAt time.Time
}

type call[T any] struct {
	wg  sync.WaitGroup
	val T
	err error
}

// TTLCache provides an in-memory TTL cache with zero-dependency singleflight deduplication
// and a bounded concurrency semaphore to prevent upstream 429 rate limits (FR-M13).
type TTLCache[T any] struct {
	ttl     time.Duration
	mu      sync.Mutex
	items   map[string]entry[T]
	inflight map[string]*call[T]
	sem     chan struct{}
}

// New creates a TTLCache with the given TTL and maximum concurrent upstream executions.
func New[T any](ttl time.Duration, maxConcurrent int) *TTLCache[T] {
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}
	if maxConcurrent <= 0 {
		maxConcurrent = 8
	}
	return &TTLCache[T]{
		ttl:      ttl,
		items:    make(map[string]entry[T]),
		inflight: make(map[string]*call[T]),
		sem:      make(chan struct{}, maxConcurrent),
	}
}

// GetOrDo returns a cached value if still fresh; otherwise coalesces concurrent callers
// sharing the same key (singleflight) and limits concurrent upstream calls via semaphore.
func (c *TTLCache[T]) GetOrDo(key string, fn func() (T, error)) (T, bool, error) {
	now := time.Now()
	c.mu.Lock()
	if item, ok := c.items[key]; ok && now.Before(item.expiresAt) {
		c.mu.Unlock()
		return item.value, true, nil
	}
	if existing, ok := c.inflight[key]; ok {
		c.mu.Unlock()
		existing.wg.Wait()
		return existing.val, true, existing.err
	}
	in := &call[T]{}
	in.wg.Add(1)
	c.inflight[key] = in
	c.mu.Unlock()

	// Acquire semaphore slot to cap upstream concurrency (FR-M13)
	c.sem <- struct{}{}
	val, err := fn()
	<-c.sem

	c.mu.Lock()
	in.val = val
	in.err = err
	if err == nil {
		c.items[key] = entry[T]{
			value:     val,
			expiresAt: time.Now().Add(c.ttl),
		}
	}
	delete(c.inflight, key)
	in.wg.Done()
	c.mu.Unlock()

	return val, false, err
}
