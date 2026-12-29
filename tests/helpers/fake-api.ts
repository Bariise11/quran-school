import type Anthropic from "@anthropic-ai/sdk";
import type { AgentClient } from "@/lib/agent/run";

// A fake of the Anthropic API for tests: no network, no key, no cost. It answers
// each call with the next prepared reply and keeps every request, so a test can
// look at exactly what would have been sent.

type Block = Anthropic.ContentBlock;
export type Reply = Anthropic.Message | Error | ((request: Anthropic.MessageCreateParamsNonStreaming, signal?: AbortSignal) => Promise<Anthropic.Message>);

let counter = 0;

export function toolUse(name: string, input: unknown = {}): Block {
  counter += 1;
  return { type: "tool_use", id: `toolu_${counter}`, name, input, caller: { type: "direct" } } as Block;
}

export function message(content: Block[], stop: string = "tool_use", usage = { input_tokens: 100, output_tokens: 20 }): Anthropic.Message {
  return { id: "msg_fake", type: "message", role: "assistant", model: "fake", content, stop_reason: stop, stop_sequence: null, usage } as unknown as Anthropic.Message;
}

export const text = (value: string): Block => ({ type: "text", text: value, citations: null }) as Block;

export function fakeApi(replies: Reply[]) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  let next = 0;
  const client: AgentClient = {
    messages: {
      async create(params, options) {
        // Keep a copy: the agent keeps adding to the same messages list.
        requests.push(JSON.parse(JSON.stringify(params)));
        const reply = replies[Math.min(next, replies.length - 1)];
        next += 1;
        if (reply instanceof Error) throw reply;
        if (typeof reply === "function") return reply(params, options?.signal);
        return reply;
      },
    },
  };
  return { client, requests, calls: () => requests.length };
}

// What the agent handed in, in the format of the submit_plan tool.
export const planItem = (slot: number, lessonType: "NEW" | "REVISION", surah: number, start: number, end: number, reason: string) => ({ slot, lesson_type: lessonType, surah, start_ayah: start, end_ayah: end, reason });
