import {
  DEFAULT_FEEDBACK_TICKET_FRAMEWORK,
  type AIbuddyProvider,
  type FeedbackTicketFramework,
} from "@aibuddy/shared";

export function inferFeedbackFrameworkFromAgentProvider(
  _provider: AIbuddyProvider | null | undefined,
): FeedbackTicketFramework {
  return DEFAULT_FEEDBACK_TICKET_FRAMEWORK;
}
