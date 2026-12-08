<script setup lang="ts">
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import { ref } from "vue";

import { createBackendFetcher } from "@/git/backendFetcher";
import { b64ToBytes, bytesToB64 } from "@/git/bytes";
import { createEngine } from "@/git/engine";
import { readOneObjectViaRange } from "@/git/packReader";
import { useSDK } from "@/plugins/sdk";

/**
 * Runtime-validation panel for the Phase 1 live checkpoint. It proves, inside a
 * real Caido instance, that the whole stack works end to end: the RPC channel,
 * binary transfer across the JSON boundary, outbound HTTP via the backend, the
 * isomorphic-git engine over the virtual FS, the decompression codec, and the
 * custom HTTP-Range packfile reader.
 */
type CheckStatus = "idle" | "running" | "pass" | "fail" | "skip" | "partial";
type Check = { id: string; label: string; status: CheckStatus; detail: string };

const sdk = useSDK();
const url = ref("http://127.0.0.1:8099/mixed/");
const running = ref(false);
const checks = ref<Check[]>([]);

const ICON: Record<CheckStatus, string> = {
  idle: "fas fa-circle",
  running: "fas fa-spinner fa-spin",
  pass: "fas fa-check-circle",
  fail: "fas fa-times-circle",
  skip: "fas fa-minus-circle",
  partial: "fas fa-info-circle",
};
/** Status colours as Caido token utilities (follow the light/dark theme). */
const TONE: Record<CheckStatus, string> = {
  idle: "text-fg-muted",
  running: "text-fg-info",
  pass: "text-fg-success",
  fail: "text-fg-danger",
  skip: "text-fg-warn",
  partial: "text-fg-info",
};

function template(): Check[] {
  return [
    { id: "rpc", label: "RPC channel (echoBytes)", status: "idle", detail: "" },
    {
      id: "binary",
      label: "Binary round-trip integrity",
      status: "idle",
      detail: "",
    },
    {
      id: "http",
      label: "Outbound HTTP + headers (probeHead)",
      status: "idle",
      detail: "",
    },
    {
      id: "engine",
      label: "Git engine read-through (connect → tree → blob)",
      status: "idle",
      detail: "",
    },
    {
      id: "inflate",
      label: "Decompression codec (offline deflate ↔ inflate)",
      status: "idle",
      detail: "",
    },
    {
      id: "pack",
      label: "Packfile Range read (one object, SHA-1 verified)",
      status: "idle",
      detail: "",
    },
  ];
}

function set(id: string, status: CheckStatus, detail: string): void {
  const c = checks.value.find((x) => x.id === id);
  if (c) {
    c.status = status;
    c.detail = detail;
  }
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const body = new Response(data).body!;
  const out = await new Response(
    body.pipeThrough(new CompressionStream("deflate")),
  ).arrayBuffer();
  return new Uint8Array(out);
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const body = new Response(data).body!;
  const out = await new Response(
    body.pipeThrough(new DecompressionStream("deflate")),
  ).arrayBuffer();
  return new Uint8Array(out);
}

async function run(): Promise<void> {
  running.value = true;
  checks.value = template();
  const base = url.value.trim();
  const fetcher = createBackendFetcher(sdk, base);

  // 1. RPC channel up.
  set("rpc", "running", "");
  try {
    const r = await sdk.backend.echoBytes("");
    if (r.kind === "Ok" && r.value === "")
      set("rpc", "pass", "echo round-trip ok");
    else set("rpc", "fail", r.kind === "Ok" ? "unexpected echo" : r.error);
  } catch (e) {
    set("rpc", "fail", msg(e));
  }

  // 2. Binary bytes survive the JSON boundary.
  set("binary", "running", "");
  try {
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i++) bytes[i] = (i * 7 + 3) & 0xff;
    const r = await sdk.backend.echoBytes(bytesToB64(bytes));
    if (r.kind !== "Ok") throw new Error(r.error);
    const back = b64ToBytes(r.value);
    const ok = back.length === 256 && back.every((b, i) => b === bytes[i]);
    set(
      "binary",
      ok ? "pass" : "fail",
      ok ? "256 bytes intact" : "byte mismatch",
    );
  } catch (e) {
    set("binary", "fail", msg(e));
  }

  // 3. Outbound HTTP via backend + header relay.
  set("http", "running", "");
  try {
    const r = await sdk.backend.probeHead(base);
    if (r.kind !== "Ok") throw new Error(r.error);
    const server =
      (r.value.headers["server"] ?? r.value.headers["Server"] ?? [])[0] ?? "—";
    set(
      "http",
      r.value.status === 200 ? "pass" : "fail",
      `HTTP ${r.value.status} · server: ${server}`,
    );
  } catch (e) {
    set("http", "fail", msg(e));
  }

  // 4. isomorphic-git engine over the virtual FS. Partial availability is an
  //    expected, NON-failing state: a missing object marks that node, never
  //    blocks browsing. Only genuine engine breakage (bad connect, SHA-256,
  //    or a tree we fetched but could not parse) is a hard failure.
  set("engine", "running", "");
  const headOid = await (async (): Promise<string | undefined> => {
    try {
      const engine = createEngine(fetcher);
      const info = await engine.connect();
      if (info.objectFormat === "sha256") {
        set("engine", "fail", "SHA-256 repository (unsupported in v1)");
        return info.headOid;
      }
      if (info.headOid === undefined) {
        set(
          "engine",
          "partial",
          "no resolvable HEAD — index-based reconstruction applies (Phase 4)",
        );
        return undefined;
      }
      const oid = info.headOid;
      let commit;
      try {
        commit = await engine.readCommit(oid);
      } catch {
        set(
          "engine",
          "partial",
          `HEAD ${oid.slice(0, 7)} resolved; commit object not retrievable here (packed/undiscoverable — pack discovery + index fallback in Phase 4)`,
        );
        return oid;
      }
      let entries;
      try {
        entries = await engine.readTree(commit.tree);
      } catch {
        set(
          "engine",
          "partial",
          `commit read; tree ${commit.tree.slice(0, 7)} not retrievable here (packed/undiscoverable — Phase 4)`,
        );
        return oid;
      }
      const blob = entries.find((e) => e.type === "blob");
      if (!blob) {
        set(
          "engine",
          "pass",
          `connected; read root tree (${entries.length} entries)`,
        );
        return oid;
      }
      try {
        const data = await engine.readBlob(blob.oid);
        set(
          "engine",
          "pass",
          `HEAD ${oid.slice(0, 7)} · read ${blob.path} (${data.length} B)`,
        );
      } catch {
        set(
          "engine",
          "partial",
          `connected; read tree; ${blob.path} object unavailable here — handled lazily per-file (Phase 4 fallback)`,
        );
      }
      return oid;
    } catch (e) {
      set("engine", "fail", msg(e));
      return undefined;
    }
  })();

  // 5. Decompression codec, offline (what the pack reader relies on).
  set("inflate", "running", "");
  try {
    const sample = new TextEncoder().encode(
      "git-explorer diagnostics ".repeat(8),
    );
    const deflated = await deflate(sample);
    const inflated = await inflate(deflated);
    const ok =
      inflated.length === sample.length &&
      inflated.every((b, i) => b === sample[i]);
    set(
      "inflate",
      ok ? "pass" : "fail",
      ok
        ? `codec ok (${deflated.length} → ${inflated.length} B)`
        : "codec mismatch",
    );
  } catch (e) {
    set("inflate", "fail", msg(e));
  }

  // 6. Lazy packfile object read via a single HTTP Range request.
  set("pack", "running", "");
  try {
    const packs = await fetcher(".git/objects/info/packs");
    if (!packs.bytes) {
      set(
        "pack",
        "skip",
        "no objects/info/packs (point at a packed repo for this check)",
      );
    } else {
      const m = /P (pack-[0-9a-f]+)\.pack/.exec(
        new TextDecoder().decode(packs.bytes),
      );
      if (!m) {
        set("pack", "skip", "no packfile listed in info/packs");
      } else {
        let oid = headOid;
        if (oid === undefined) {
          const mainRef = await fetcher(".git/refs/heads/main");
          const text = mainRef.bytes
            ? new TextDecoder().decode(mainRef.bytes).trim()
            : "";
          oid = text !== "" ? text : undefined;
        }
        if (oid === undefined) {
          set("pack", "skip", "no commit oid available to read");
        } else {
          const obj = await readOneObjectViaRange(fetcher, m[1]!, oid);
          set(
            "pack",
            obj.verified ? "pass" : "fail",
            `${obj.type} ${oid.slice(0, 7)} via Range · SHA-1 ${obj.verified ? "verified" : "MISMATCH"}`,
          );
        }
      }
    }
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "DELTA_UNSUPPORTED")
      set("pack", "skip", "HEAD commit is delta-encoded — try another repo");
    else set("pack", "fail", msg(e));
  }

  running.value = false;
}
</script>

<template>
  <div class="flex flex-col gap-4 p-4 h-full">
    <div class="flex flex-col gap-1">
      <h2 class="text-heading font-bold">Diagnostics</h2>
      <p class="text-caption text-fg-subtle">
        Runtime self-check. Point at an exposed <code>.git/</code> base URL and
        run the probes. On a partially accessible repo, unavailable objects are
        reported as <span class="text-fg-info">partial</span> (expected) — never
        as a failure.
      </p>
    </div>

    <div class="flex gap-2 items-center">
      <InputText
        v-model="url"
        class="flex-1"
        placeholder="https://target.test/.git/"
        :disabled="running"
      />
      <Button
        :label="running ? 'Running…' : 'Run checks'"
        icon="fas fa-play"
        :disabled="running"
        @click="run"
      />
    </div>

    <div class="flex flex-col gap-1">
      <div
        v-for="c in checks"
        :key="c.id"
        class="flex items-start gap-3 py-2 px-3 rounded border border-line-default"
      >
        <i
          :class="[ICON[c.status], TONE[c.status], 'mt-0.5 w-4 text-center']"
        />
        <div class="flex flex-col">
          <span class="text-caption font-medium">{{ c.label }}</span>
          <span v-if="c.detail" class="text-caption text-fg-subtle break-all">{{
            c.detail
          }}</span>
        </div>
      </div>
      <p v-if="checks.length === 0" class="text-caption text-fg-subtle">
        No checks run yet.
      </p>
    </div>
  </div>
</template>
