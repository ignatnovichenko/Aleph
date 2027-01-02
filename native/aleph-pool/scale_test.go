package main

import (
	"context"
	"fmt"
	"math"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// Optional loopback scale experiment. Each testDevice has its own tsnet stack,
// control-plane identity, private listener and network map. Only Codex and its
// local history are simulated. No remote account or external relay is used.
func TestPoolScale(t *testing.T) {
	raw := os.Getenv("ALEPH_POOL_SCALE")
	if raw == "" {
		t.Skip("set ALEPH_POOL_SCALE=5,10,20,50,100 to measure local clients")
	}
	control := testControl(t, true)
	nodes := []*network{}
	for _, s := range strings.Split(raw, ",") {
		size, err := strconv.Atoi(s)
		if err != nil || size < 2 || size > 250 || size <= len(nodes) {
			t.Fatal("invalid sample")
		}
		began := time.Now()
		for len(nodes) < size {
			h, _ := fakeHost(t.TempDir(), len(nodes), 48)
			nodes = append(nodes, testDevice(t, control, len(nodes), h))
			if len(nodes)%10 == 0 {
				t.Logf("%d devices enrolled", len(nodes))
			}
		}
		main := nodes[0]
		v := waitDevices(t, main, size)
		ready := time.Since(began)
		ids := []string{}
		for _, n := range nodes[1:] {
			st := waitDevices(t, n, size)
			ids = append(ids, st.self.ID)
		}
		t.Logf("available %d including this device, latest enrolments %s", len(v.nodes), ready)
		var calls, warm, heads, reads []int64
		cold := int64(0)
		failed := 0
		// Do not benchmark a coordinated request storm immediately after joining
		// all machines. Record the cold pass separately, then sample steady use.
		for run := 0; run < 26; run++ {
			if run == 1 {
				time.Sleep(4 * time.Second)
			}
			if run > 1 {
				time.Sleep(180 * time.Millisecond)
			}
			begin := time.Now()
			ctx, stop := context.WithTimeout(t.Context(), 20*time.Second)
			var mu sync.Mutex
			var wg sync.WaitGroup
			sem := make(chan struct{}, 12)
			first := int64(0)
			var example summary
			var host peer
			for _, id := range ids {
				p := v.nodes[id]
				sem <- struct{}{}
				wg.Go(func() {
					defer func() { <-sem }()
					start := time.Now()
					r := main.command(ctx, request{Host: p.ID, Query: query{Op: "list"}}).Result
					latency := time.Since(start).Microseconds()
					mu.Lock()
					defer mu.Unlock()
					if r.Error != "" || len(r.Rows) != 32 {
						failed++
						if failed <= 3 {
							t.Logf("list failure %v on %s", r.Error, p.Name)
						}
						return
					}
					if first == 0 {
						first = time.Since(begin).Microseconds()
						example = r.Rows[0]
						host = p
					}
					if run > 0 {
						calls = append(calls, latency)
					}
				})
			}
			wg.Wait()
			elapsed := time.Since(begin).Microseconds()
			if run == 0 {
				cold = elapsed
			} else {
				warm = append(warm, elapsed)
				heads = append(heads, first)
			}
			if example.Thread != "" {
				start := time.Now()
				r := main.command(ctx, request{Host: host.ID, Query: query{Op: "read", Project: example.Project, Profile: example.Profile, Thread: example.Thread}}).Result
				if r.Error != "" || len(r.Messages) != 2 {
					if failed < 3 {
						t.Logf("read failure %v on %s", r.Error, host.Name)
					}
					failed++
				} else {
					reads = append(reads, time.Since(start).Microseconds())
				}
			}
			stop()
		}
		runtime.GC()
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		p := func(data []int64, q float64) float64 {
			if len(data) == 0 {
				return -1
			}
			slices.Sort(data)
			return float64(data[int(math.Ceil(float64(len(data))*q))-1]) / 1000
		}
		t.Log(fmt.Sprintf("SCALE n=%d cold=%.1f first95=%.2f total50=%.1f total95=%.1f per95=%.2f read95=%.2f heapMiB=%d failures=%d",
			size, float64(cold)/1000, p(heads, .95), p(warm, .5), p(warm, .95), p(calls, .95), p(reads, .95), mem.HeapAlloc>>20, failed))
		if failed > 0 {
			t.Fail()
		}
	}
}
