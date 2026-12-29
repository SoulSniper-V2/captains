/** An app in the list. `slug` is Composio's name for it. */
export interface App {
  readonly slug: string;
  readonly name: string;
  readonly about: string;
  readonly group: AppGroup;
}

export const APP_GROUPS = ["Everyday", "Team", "Code", "Customers", "Files and media"] as const;
export type AppGroup = (typeof APP_GROUPS)[number];

const app = (group: AppGroup, slug: string, name: string, about: string): App => ({
  slug,
  name,
  about,
  group,
});

/** Only apps that Composio has a sign-in for, so none of them asks for a key of its own. */
export const APPS: ReadonlyArray<App> = [
  app("Everyday", "gmail", "Gmail", "Read, sort and draft email"),
  app("Everyday", "googlecalendar", "Google Calendar", "See the day and book time"),
  app("Everyday", "outlook", "Outlook", "Microsoft mail and calendar"),
  app("Everyday", "notion", "Notion", "Pages and databases"),
  app("Everyday", "todoist", "Todoist", "Add and check off tasks"),
  app("Everyday", "googletasks", "Google Tasks", "Your to-do lists"),
  app("Everyday", "calendly", "Calendly", "See who booked time"),
  app("Team", "slack", "Slack", "Channels and messages"),
  app("Team", "microsoft_teams", "Microsoft Teams", "Chats and meetings"),
  app("Team", "discord", "Discord", "Your account and servers"),
  app("Team", "zoom", "Zoom", "Meetings and recordings"),
  app("Team", "googlemeet", "Google Meet", "Meetings and transcripts"),
  app("Team", "asana", "Asana", "Projects and tasks"),
  app("Team", "trello", "Trello", "Boards, lists and cards"),
  app("Team", "clickup", "ClickUp", "Tasks and docs"),
  app("Team", "monday", "monday.com", "Boards and items"),
  app("Code", "github", "GitHub", "Issues and pull requests"),
  app("Code", "linear", "Linear", "Issues, projects and cycles"),
  app("Code", "jira", "Jira", "Issues and sprints"),
  app("Code", "gitlab", "GitLab", "Merge requests and issues"),
  app("Code", "sentry", "Sentry", "Errors and what caused them"),
  app("Code", "supabase", "Supabase", "Databases and projects"),
  app("Code", "pagerduty", "PagerDuty", "Incidents and who is on call"),
  app("Code", "confluence", "Confluence", "Team pages and spaces"),
  app("Customers", "stripe", "Stripe", "Payments and customers"),
  app("Customers", "hubspot", "HubSpot", "Contacts and deals"),
  app("Customers", "salesforce", "Salesforce", "Accounts, leads and reports"),
  app("Customers", "attio", "Attio", "People, companies and deals"),
  app("Customers", "intercom", "Intercom", "Conversations with customers"),
  app("Customers", "zendesk", "Zendesk", "Support tickets"),
  app("Customers", "resend", "Resend", "Send email from your domain"),
  app("Customers", "mailchimp", "Mailchimp", "Audiences and campaigns"),
  app("Customers", "linkedin", "LinkedIn", "Your profile and posts"),
  app("Customers", "reddit", "Reddit", "Search, read and post"),
  app("Files and media", "googledrive", "Google Drive", "Find, read and share files"),
  app("Files and media", "googledocs", "Google Docs", "Read and write documents"),
  app("Files and media", "googlesheets", "Google Sheets", "Read and fill in sheets"),
  app("Files and media", "airtable", "Airtable", "Bases, tables and records"),
  app("Files and media", "dropbox", "Dropbox", "Find and share files"),
  app("Files and media", "one_drive", "OneDrive", "Files from Microsoft"),
  app("Files and media", "figma", "Figma", "Files and comments"),
  app("Files and media", "canva", "Canva", "Designs and exports"),
  app("Files and media", "youtube", "YouTube", "Videos and captions"),
];

export const appNamed = (slug: string): App | undefined =>
  APPS.find((entry) => entry.slug === slug);

/** An app that is not in the list still gets a readable name: "google_maps" is "Google Maps". */
export const appName = (slug: string): string =>
  appNamed(slug)?.name ??
  slug
    .split("_")
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");

/** GitHub, for one, is dark on light and light on dark. */
export const appLogo = (slug: string, isDark = false) =>
  `https://logos.composio.dev/api/${slug}${isDark ? "?theme=dark" : ""}`;

/** What the user typed, as Composio would name it. Null when no app could have that name. */
export function slugOf(typed: string): string | null {
  const slug = typed
    .trim()
    .toLowerCase()
    .replace(/[\s.-]+/gu, "_");
  return /^[a-z0-9_]{2,48}$/u.test(slug) ? slug : null;
}

/** Connected apps lead. A search looks at names first, then at what the apps do. */
export function findApps(
  query: string,
  group: AppGroup | null,
  connected: ReadonlyArray<string> = [],
): App[] {
  const words = query.trim().toLowerCase();
  const others = connected
    .filter((slug) => !appNamed(slug))
    .map((slug): App => ({ slug, name: appName(slug), about: "Connected", group: "Everyday" }));
  const rank = (entry: App) => {
    if (words === "") return connected.includes(entry.slug) ? 0 : 1;
    const name = entry.name.toLowerCase();
    if (name.startsWith(words)) return 0;
    if (name.includes(words) || entry.slug.includes(words)) return 1;
    return entry.about.toLowerCase().includes(words) ? 2 : -1;
  };
  return [...APPS, ...(group === null ? others : [])]
    .filter((entry) => (group === null || entry.group === group) && rank(entry) >= 0)
    .toSorted((a, b) => rank(a) - rank(b));
}

/** The apps in a call to Composio's tools: "GMAIL_FETCH_EMAILS" is from Gmail. */
export function appsInCall(input: unknown): string[] {
  const tools = (input as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(tools)) return [];
  const slugs = tools.flatMap((tool) => {
    const slug: unknown = (tool as { tool_slug?: unknown } | null)?.tool_slug;
    if (typeof slug !== "string") return [];
    const name = slug.toLowerCase();
    const known = APPS.filter((entry) => name.startsWith(`${entry.slug}_`)).toSorted(
      (a, b) => b.slug.length - a.slug.length,
    )[0];
    return [known?.slug ?? name.split("_")[0]!];
  });
  return [...new Set(slugs)].map(appName);
}
