package main

import (
	"context"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"tailscale.com/ipn/store/mem"
	"tailscale.com/net/netns"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/logger"
)

func testControl(t *testing.T, shared bool) string {
	t.Helper()
	for _, name := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"} {
		t.Setenv(name, "")
	}
	netns.SetEnabled(false)
	t.Cleanup(func() { netns.SetEnabled(true) })
	ctrl := &testcontrol.Server{
		DERPMap:        integration.RunDERPAndSTUN(t, logger.Discard, "127.0.0.1"),
		DNSConfig:      &tailcfg.DNSConfig{Proxied: true},
		MagicDNSDomain: "aleph-test.ts.net", TailnetID: "aleph-test", Logf: logger.Discard,
		AllNodesSameUser: shared,
		AllOnline:        true,
	}
	ctrl.HTTPTestServer = httptest.NewUnstartedServer(ctrl)
	ctrl.HTTPTestServer.Start()
	t.Cleanup(ctrl.HTTPTestServer.Close)
	return ctrl.HTTPTestServer.URL
}

func testDevice(t *testing.T, control string, index int, h *host) *network {
	t.Helper()
	ts := &tsnet.Server{Dir: t.TempDir(), Hostname: fmt.Sprintf("aleph-lab-%03d", index),
		ControlURL: control, Store: new(mem.Store), Ephemeral: true, Logf: logger.Discard, UserLogf: logger.Discard}
	n, err := newNetwork(ts, h)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.close)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	if _, err = ts.Up(ctx); err != nil {
		t.Fatal(err)
	}
	// The coordinator may know about the node before its local DERP is usable.
	for ts.Sys().HealthTracker.Get().GetDERPRegionReceivedTime(1).IsZero() {
		select {
		case <-ctx.Done():
			t.Fatal("DERP was not ready")
		case <-time.After(20 * time.Millisecond):
		}
	}
	return n
}
func waitDevices(t *testing.T, n *network, count int) *view {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 18*time.Second)
	defer cancel()
	for {
		v, err := n.snapshot(ctx, true)
		if err != nil {
			t.Fatal(err)
		}
		if len(v.nodes) >= count {
			return v
		}
		if ctx.Err() != nil {
			t.Fatalf("expected %d, received %d, state %s", count, len(v.nodes), v.Phase)
		}
		time.Sleep(80 * time.Millisecond)
	}
}

func TestPersonalNetwork(t *testing.T) {
	addr := testControl(t, true)
	a := testDevice(t, addr, 1, newHost(t.TempDir(), nil))
	b := testDevice(t, addr, 2, newHost(t.TempDir(), nil))
	v := waitDevices(t, a, 2)
	dest := waitDevices(t, b, 2)
	p := v.nodes[dest.self.ID]
	if !p.Owner || p.Local {
		t.Fatalf("wrong owner: %+v", p)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	// A round trip reaches the peer even when Codex isn't installed.
	if r := a.fetch(ctx, p, query{Op: "list"}); r.Error != unavailable {
		t.Fatalf("want Codex missing, got %+v", r)
	}
	if r := a.fetch(ctx, p, query{Op: "team"}); r.Error != invalid {
		t.Fatal("remote team management was not rejected")
	}
}
