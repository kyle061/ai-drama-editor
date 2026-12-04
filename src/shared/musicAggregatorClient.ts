// ============================================================================
// Thin Local REST Client for the Go Music Aggregator Sidecar (FR-M01~M14)
// NOTE: License classification & export guard live strictly in services/music-aggregator (Go).
// ============================================================================

export interface AggregatorMusicTrack {
  id: string;
  source: string;
  source_id: string;
  title: string;
  artist: string;
  duration_sec: number;
  bpm?: number;
  bpm_label?: string;
  cover_url?: string;
  preview_url?: string;
  stream_url?: string;
  preview_notice?: string;
  license: string;
  license_level: "A" | "B" | "C" | "D";
  attribution?: string;
  can_add_to_timeline: boolean;
  can_export: boolean;
}

export interface AggregatorSearchResponse {
  query: string;
  results: AggregatorMusicTrack[];
  partial_sources?: string[];
  partial_warning?: string;
  cache_hit: boolean;
}

export interface AggregatorVerifyExportResponse {
  export_allowed: boolean;
  checks: Array<{
    id: string;
    license_level: "A" | "B" | "C" | "D";
    can_export: boolean;
    missing_attribution?: boolean;
    reason?: string;
  }>;
}

export class MusicAggregatorClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(baseUrl = "http://127.0.0.1:3798", fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.fetchImpl = fetchImpl;
  }

  async search(params: {
    q: string;
    commercialOnly?: boolean;
    mood?: string;
    bpmMin?: number;
    bpmMax?: number;
    limit?: number;
  }): Promise<AggregatorSearchResponse> {
    const sp = new URLSearchParams();
    sp.set("q", params.q);
    if (params.commercialOnly) sp.set("commercial_only", "true");
    if (params.mood) sp.set("mood", params.mood);
    if (params.bpmMin) sp.set("bpm_min", String(params.bpmMin));
    if (params.bpmMax) sp.set("bpm_max", String(params.bpmMax));
    if (params.limit) sp.set("limit", String(params.limit));
    const res = await this.fetchImpl(`${this.baseUrl}/api/music/search?${sp.toString()}`);
    if (!res.ok) throw new Error(`music-aggregator search failed: ${res.status}`);
    return (await res.json()) as AggregatorSearchResponse;
  }

  async addToTimeline(payload: {
    track: AggregatorMusicTrack;
    project_path?: string;
    video_duration_sec: number;
    fade_out_sec: number;
  }): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/music/timeline/add`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json()) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, body };
  }

  async verifyExport(tracks: Array<Record<string, unknown>>): Promise<AggregatorVerifyExportResponse> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/music/verify-export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tracks }),
    });
    if (!res.ok) throw new Error(`music-aggregator verify-export failed: ${res.status}`);
    return (await res.json()) as AggregatorVerifyExportResponse;
  }
}
