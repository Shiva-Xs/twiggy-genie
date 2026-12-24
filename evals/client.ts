// Talks to a running Twiggy the way a person does: one message at a time, over HTTP.
export type ToolCall = { name: string; input: Record<string, unknown>; output: Record<string, unknown> };
export type Turn = {
  said: string;
  reply: string;
  tools: ToolCall[];
  ms: number;
  models: string[];
  inputTokens: number;
  outputTokens: number;
};
export type Profile = { diet: string; allergens: string[]; city: string; budget?: number };

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openSession(baseUrl: string, profile: Profile) {
  const request = async (path: string, init: RequestInit = {}, retries = 4): Promise<Response> => {
    const response = await fetch(baseUrl + path, init);
    if (response.status === 429 && retries > 0) {
      await sleep(20_000);
      return request(path, init, retries - 1);
    }
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    return response;
  };
  const json = { "content-type": "application/json" };
  const { token } = (await (await request("/api/eval/token", { method: "POST", headers: json, body: JSON.stringify(profile) })).json()) as {
    token: string;
  };
  const headers = { ...json, authorization: `Bearer ${token}` };

  return {
    get: async <T>(path: string) => (await (await request(path, { headers })).json()) as T,
    async say(text: string): Promise<Turn> {
      const started = performance.now();
      const response = await request("/api/chat", { method: "POST", headers, body: JSON.stringify({ text }) });
      return { said: text, ...readStream(await response.text()), ms: Math.round(performance.now() - started) };
    },
  };
}
export type Session = Awaited<ReturnType<typeof openSession>>;

/** Collects the AI SDK's event stream into the reply, the tool calls and the token counts. */
function readStream(body: string): Omit<Turn, "said" | "ms"> {
  let reply = "";
  const tools = new Map<string, ToolCall>();
  let metadata = { models: [] as string[], input_tokens: 0, output_tokens: 0 };
  for (const line of body.split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    const event = JSON.parse(line.slice(6)) as Record<string, any>;
    if (event.type === "text-start" && reply) reply += "\n";
    if (event.type === "text-delta") reply += event.delta;
    if (event.type === "tool-input-available") tools.set(event.toolCallId, { name: event.toolName, input: event.input, output: {} });
    if (event.type === "tool-output-available") tools.get(event.toolCallId)!.output = event.output;
    if (event.type === "error") throw new Error(event.errorText);
    if (event.messageMetadata) metadata = { ...metadata, ...event.messageMetadata };
  }
  return {
    reply: reply.trim(),
    tools: [...tools.values()],
    models: metadata.models,
    inputTokens: metadata.input_tokens,
    outputTokens: metadata.output_tokens,
  };
}
