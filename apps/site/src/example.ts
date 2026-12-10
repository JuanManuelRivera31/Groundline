// A real /v1/ask response recorded from the deployed demo on 2026-12-01 (S4b live test,
// chip "How can I share my stats dashboard publicly with a link?"), shown in the chat as a
// labelled example until the visitor asks something. The quote is from the Plausible docs (CC BY-SA 4.0).
import type { AskResponseBody } from '@groundline/widget';

export const EXAMPLE_QUESTION = 'How can I share my stats dashboard publicly with a link?';

export const EXAMPLE_RESPONSE: AskResponseBody = {
  conversation_id: 'f54da917-5905-43ed-807b-a998981c6cbd',
  status: 'answered',
  answer: 'Within the Visibility section of your website settings, you can choose to be transparent and make your website stats public so anyone with your stats dashboard link can view them [1].',
  sources: [
    {
      n: 1,
      title: 'Open up your website stats to the public',
      url: 'https://plausible.io/docs/visibility',
      quotes: [
        'Within the **Visibility** section of your website settings, you can choose to be transparent and make your website stats public so anyone with your stats dashboard link can view them.'
      ]
    }
  ],
  articles: [],
  handoff_offered: false,
  lang: 'en',
  // Recorded before the answer cache existed (S4e); the example never shows the cached label.
  cached: false,
  cached_at: null,
};
