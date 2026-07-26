export interface PlaceAgentCallInput {
  /** Number to dial, E.164. */
  to: string;
  /** What the agent is trying to accomplish, in plain language. */
  objective: string;
  /** Spoken before anything else, so the callee learns they are being recorded. */
  disclosure: string;
  /** Correlates the provider's later webhook back to an account. */
  userId: string;
}

export interface PlacedAgentCall {
  /** Provider-side call id, stored as Call.externalId. */
  externalId: string;
}

/**
 * Outbound voice agents are the one part of this system with no open standard,
 * so the concrete vendor sits behind this interface. Everything downstream —
 * the webhook shape aside — deals in Calls and transcripts like any other
 * source.
 */
export interface VoiceAgentProvider {
  readonly name: string;
  placeCall(input: PlaceAgentCallInput): Promise<PlacedAgentCall>;
}

export { VapiProvider, getVoiceAgent } from "./vapi";
