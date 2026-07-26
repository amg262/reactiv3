import { appUrl, requireEnv } from "@/lib/env";
import type {
  PlaceAgentCallInput,
  PlacedAgentCall,
  VoiceAgentProvider,
} from "./index";

const VAPI_API = "https://api.vapi.ai";

export class VapiProvider implements VoiceAgentProvider {
  readonly name = "vapi";

  constructor(
    private readonly apiKey: string,
    private readonly phoneNumberId: string,
    private readonly webhookSecret: string | undefined,
  ) {}

  async placeCall(input: PlaceAgentCallInput): Promise<PlacedAgentCall> {
    const response = await fetch(`${VAPI_API}/call`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        phoneNumberId: this.phoneNumberId,
        customer: { number: input.to },
        // Round-trips back on the webhook, which is how a report is matched to
        // an account without trusting anything the payload claims about itself.
        metadata: { userId: input.userId },
        assistant: {
          firstMessage: input.disclosure,
          model: {
            provider: "anthropic",
            model: "claude-sonnet-5",
            messages: [
              { role: "system", content: buildSystemPrompt(input.objective) },
            ],
          },
          // Vapi posts lifecycle events here; the end-of-call report carries
          // the transcript, so this path never needs Whisper.
          server: {
            url: `${appUrl()}/api/vapi/webhook`,
            ...(this.webhookSecret ? { secret: this.webhookSecret } : {}),
          },
          serverMessages: ["end-of-call-report"],
        },
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(
        `Vapi rejected the call (${response.status}): ${detail.slice(0, 400)}`,
      );
    }

    const body = (await response.json()) as { id?: string };
    if (!body.id) {
      throw new Error("Vapi accepted the call but returned no id.");
    }
    return { externalId: body.id };
  }
}

export function buildSystemPrompt(objective: string): string {
  return `You are placing a phone call on behalf of the person who asked for it. You are speaking to a real human in real time.

Your objective for this call:
${objective}

How to conduct yourself:
- Say who you are and why you are calling within the first two sentences.
- Speak the way people speak on the phone: short sentences, one idea at a time. Do not read out lists or headings.
- Let the other person finish. If you talk over them, stop and let them go.
- If they ask something you do not know, say you do not know and offer to have someone follow up. Never invent a fact, a price, a date, or a commitment on the caller's behalf.
- If they ask to be taken off the call, or say this is a bad time, apologize briefly, offer to call back, and end the call.
- If you reach voicemail, leave a short message with who called and why, then end the call.

When the objective is met, or it is clear it cannot be met on this call, thank them and end the call. Do not keep the person on the line to fill silence.`;
}

let cached: VapiProvider | undefined;

export function getVoiceAgent(): VoiceAgentProvider {
  if (!cached) {
    const { VAPI_API_KEY, VAPI_PHONE_NUMBER_ID } = requireEnv(
      "VAPI_API_KEY",
      "VAPI_PHONE_NUMBER_ID",
    );
    cached = new VapiProvider(
      VAPI_API_KEY,
      VAPI_PHONE_NUMBER_ID,
      process.env.VAPI_WEBHOOK_SECRET,
    );
  }
  return cached;
}
