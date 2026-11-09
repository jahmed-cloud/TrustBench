// The author's links, in one place: the sidebar, the footer and the About page all read them from here.

export const AUTHOR: { name: string; website: string; websiteLabel: string; github: string; sponsor: string; email: string; bio: string } = {
  name: 'Junaid Ahmed',
  website: 'https://jahmed.cloud',
  websiteLabel: 'jahmed.cloud',
  github: 'https://github.com/jahmed-cloud',
  sponsor: 'https://github.com/sponsors/jahmed-cloud',
  email: 'iam@jahmed.cloud',
  // PLACEHOLDER (bio): one line about the author, to be written by Junaid. Empty on purpose; the About page shows nothing until it is filled in.
  bio: '',
};

/** Spread onto every link that leaves TrustBench: opens in a new tab, with no opener and no referrer. */
export const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' } as const;
