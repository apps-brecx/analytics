// Post-purchase survey: "How did you first hear about us?"
export const SURVEY_OPTIONS: { answer: string; channel: string }[] = [
  { answer: "Facebook or Instagram", channel: "meta_paid" },
  { answer: "TikTok", channel: "tiktok_paid" },
  { answer: "Google search", channel: "google_paid" },
  { answer: "YouTube", channel: "google_paid" },
  { answer: "A friend or family member", channel: "referral" },
  { answer: "An influencer or creator", channel: "affiliate" },
  { answer: "Email or text from us", channel: "email" },
  { answer: "Amazon or another marketplace", channel: "referral" },
  { answer: "In a store", channel: "referral" },
  { answer: "ChatGPT or another AI assistant", channel: "ai_assistant" },
  { answer: "Other", channel: "other" },
];
export function surveyChannel(answer: string): string | null {
  return SURVEY_OPTIONS.find((o) => o.answer === answer)?.channel ?? null;
}
