/* ═══════════════════════════════════════════════════
   PROFILE CHECK — PUBLIC PLATFORM LIST
   Edit freely. Each entry is checked for every username
   the client enters. Only PUBLIC, logged-out profile URLs.

   Fields
     name      display name
     category  'dating' | 'social' | 'creator' | 'community' | 'tech'
     url       public profile URL shown in the report ({u} = username)
     probe     optional URL actually requested (e.g. a public JSON endpoint)
     check     how "not found" is detected:
                 'status'   → HTTP 404/410 (or notFoundStatus) means not found
                 'text'     → body contains any notFound string means not found
                 'redirect' → being redirected away from the profile means not found
                 'manual'   → not probed: the site shows the same page to logged-out
                              visitors whether or not the account exists. Listed on
                              the admin page as a manual check, never counted.
     notFound       strings for check:'text'
     notFoundExact  body (trimmed) equal to this means not found
     notFoundStatus status codes meaning not found (default [404, 410])
     foundText      optional: body must contain one of these to count as found
                    ({u} is replaced by the username, compared case-insensitively)
     pattern        optional regex the username must match, otherwise skipped

   Every scan also probes each platform with a random
   username that cannot exist. If that control ALSO looks
   "found", the platform is marked unverifiable for that
   scan and none of its hits are counted. This keeps the
   preview numbers honest when a site changes or blocks us.
═══════════════════════════════════════════════════ */

export const PLATFORMS = [
  /* ── Dating & adult ── */
  { name: 'Tinder',        category: 'dating', url: 'https://tinder.com/@{u}', check: 'status', foundText: ['(@{u}) | Tinder'] },
  { name: 'OnlyFans',      category: 'dating', url: 'https://onlyfans.com/{u}', check: 'manual' },
  { name: 'Fansly',        category: 'dating', url: 'https://fansly.com/{u}', probe: 'https://apiv3.fansly.com/api/v1/account?usernames={u}', check: 'text', notFound: ['"response":[]'] },
  { name: 'Chaturbate',    category: 'dating', url: 'https://chaturbate.com/{u}/', check: 'status' },
  { name: 'Pornhub',       category: 'dating', url: 'https://www.pornhub.com/users/{u}', check: 'status' },

  /* ── Social ── */
  { name: 'Instagram',     category: 'social', url: 'https://www.instagram.com/{u}/', check: 'manual' },
  { name: 'TikTok',        category: 'social', url: 'https://www.tiktok.com/@{u}', check: 'manual' },
  { name: 'Snapchat',      category: 'social', url: 'https://www.snapchat.com/add/{u}', check: 'status' },
  { name: 'X (Twitter)',   category: 'social', url: 'https://x.com/{u}', check: 'status' },
  { name: 'Threads',       category: 'social', url: 'https://www.threads.net/@{u}', check: 'manual' },
  { name: 'Facebook',      category: 'social', url: 'https://www.facebook.com/{u}', check: 'manual' },
  { name: 'YouTube',       category: 'social', url: 'https://www.youtube.com/@{u}', check: 'status' },
  { name: 'Reddit',        category: 'social', url: 'https://www.reddit.com/user/{u}', probe: 'https://www.reddit.com/user/{u}/about.json', check: 'status' },
  { name: 'Pinterest',     category: 'social', url: 'https://www.pinterest.com/{u}/', check: 'status', foundText: [' - Profile | Pinterest'] },
  { name: 'Tumblr',        category: 'social', url: 'https://{u}.tumblr.com', check: 'status', pattern: '^[A-Za-z0-9-]+$' },
  { name: 'Bluesky',       category: 'social', url: 'https://bsky.app/profile/{u}.bsky.social', probe: 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor={u}.bsky.social', check: 'status', notFoundStatus: [400, 404], pattern: '^[A-Za-z0-9-]+$' },
  { name: 'Mastodon (mastodon.social)', category: 'social', url: 'https://mastodon.social/@{u}', probe: 'https://mastodon.social/api/v1/accounts/lookup?acct={u}', check: 'status' },
  { name: 'Telegram',      category: 'social', url: 'https://t.me/{u}', check: 'text', notFound: ['<title>Telegram Messenger</title>', 'If you have <strong>Telegram</strong>, you can contact <a class="tgme_username_link"'], pattern: '^[A-Za-z0-9_]{5,32}$' },
  { name: 'VK',            category: 'social', url: 'https://vk.com/{u}', check: 'status' },
  { name: 'Flickr',        category: 'social', url: 'https://www.flickr.com/people/{u}', check: 'status' },
  { name: 'Vimeo',         category: 'social', url: 'https://vimeo.com/{u}', check: 'status' },
  { name: 'SoundCloud',    category: 'social', url: 'https://soundcloud.com/{u}', check: 'status' },
  { name: 'Last.fm',       category: 'social', url: 'https://www.last.fm/user/{u}', check: 'status' },
  { name: 'Mixcloud',      category: 'social', url: 'https://www.mixcloud.com/{u}/', probe: 'https://api.mixcloud.com/{u}/', check: 'status' },
  { name: 'Letterboxd',    category: 'social', url: 'https://letterboxd.com/{u}/', check: 'status' },
  { name: 'Wattpad',       category: 'social', url: 'https://www.wattpad.com/user/{u}', check: 'status' },
  { name: 'DeviantArt',    category: 'social', url: 'https://www.deviantart.com/{u}', check: 'status' },
  { name: 'Linktree',      category: 'social', url: 'https://linktr.ee/{u}', check: 'status' },
  { name: 'About.me',      category: 'social', url: 'https://about.me/{u}', check: 'status' },
  { name: 'Gravatar',      category: 'social', url: 'https://gravatar.com/{u}', probe: 'https://en.gravatar.com/{u}.json', check: 'status' },
  { name: 'Untappd',       category: 'social', url: 'https://untappd.com/user/{u}', check: 'status' },
  { name: 'MyAnimeList',   category: 'social', url: 'https://myanimelist.net/profile/{u}', check: 'status' },

  /* ── Creator, payments & marketplaces ── */
  { name: 'Patreon',       category: 'creator', url: 'https://www.patreon.com/{u}', check: 'status' },
  { name: 'Ko-fi',         category: 'creator', url: 'https://ko-fi.com/{u}', check: 'status' },
  { name: 'Buy Me a Coffee', category: 'creator', url: 'https://www.buymeacoffee.com/{u}', check: 'status' },
  { name: 'Gumroad',       category: 'creator', url: 'https://{u}.gumroad.com', check: 'status', pattern: '^[A-Za-z0-9]+$' },
  { name: 'Cash App',      category: 'creator', url: 'https://cash.app/${u}', check: 'status' },
  { name: 'Venmo',         category: 'creator', url: 'https://account.venmo.com/u/{u}', check: 'status' },
  { name: 'eBay',          category: 'creator', url: 'https://www.ebay.com/usr/{u}', check: 'text', notFound: ['The User ID you entered was not found'] },
  { name: 'Poshmark',      category: 'creator', url: 'https://poshmark.com/closet/{u}', check: 'status' },
  { name: 'Depop',         category: 'creator', url: 'https://www.depop.com/{u}/', check: 'status' },
  { name: 'Etsy',          category: 'creator', url: 'https://www.etsy.com/people/{u}', check: 'status' },
  { name: 'Fiverr',        category: 'creator', url: 'https://www.fiverr.com/{u}', check: 'status' },
  { name: 'Behance',       category: 'creator', url: 'https://www.behance.net/{u}', check: 'status' },
  { name: 'Dribbble',      category: 'creator', url: 'https://dribbble.com/{u}', check: 'status' },
  { name: 'Bandcamp',      category: 'creator', url: 'https://bandcamp.com/{u}', check: 'status' },

  /* ── Forums, gaming & community ── */
  { name: 'Steam',         category: 'community', url: 'https://steamcommunity.com/id/{u}', check: 'text', notFound: ['The specified profile could not be found.'] },
  { name: 'Chess.com',     category: 'community', url: 'https://www.chess.com/member/{u}', probe: 'https://api.chess.com/pub/player/{u}', check: 'status' },
  { name: 'Lichess',       category: 'community', url: 'https://lichess.org/@/{u}', probe: 'https://lichess.org/api/user/{u}', check: 'status' },
  { name: 'Duolingo',      category: 'community', url: 'https://www.duolingo.com/profile/{u}', probe: 'https://www.duolingo.com/2017-06-30/users?username={u}', check: 'text', notFound: ['"users":[]'] },
  { name: 'Hacker News',   category: 'community', url: 'https://news.ycombinator.com/user?id={u}', probe: 'https://hacker-news.firebaseio.com/v0/user/{u}.json', check: 'text', notFoundExact: 'null' },
  { name: 'Disqus',        category: 'community', url: 'https://disqus.com/by/{u}/', check: 'status' },
  { name: 'Pastebin',      category: 'community', url: 'https://pastebin.com/u/{u}', check: 'status' },
  { name: 'Kick',          category: 'community', url: 'https://kick.com/{u}', probe: 'https://kick.com/api/v2/channels/{u}', check: 'status' },
  { name: 'Quora',         category: 'community', url: 'https://www.quora.com/profile/{u}', check: 'status' },
  { name: 'Wikipedia',     category: 'community', url: 'https://en.wikipedia.org/wiki/User:{u}', check: 'status' },

  /* ── Tech & blogs ── */
  { name: 'GitHub',        category: 'tech', url: 'https://github.com/{u}', check: 'status' },
  { name: 'GitLab',        category: 'tech', url: 'https://gitlab.com/{u}', probe: 'https://gitlab.com/api/v4/users?username={u}', check: 'text', notFoundExact: '[]' },
  { name: 'Dev.to',        category: 'tech', url: 'https://dev.to/{u}', check: 'status' },
  { name: 'Replit',        category: 'tech', url: 'https://replit.com/@{u}', check: 'status' },
  { name: 'Kaggle',        category: 'tech', url: 'https://www.kaggle.com/{u}', check: 'status' },
  { name: 'Keybase',       category: 'tech', url: 'https://keybase.io/{u}', check: 'status' },
  { name: 'Medium',        category: 'tech', url: 'https://medium.com/@{u}', check: 'status', foundText: ['– Medium"'] },
  { name: 'Blogger',       category: 'tech', url: 'https://{u}.blogspot.com', check: 'status', pattern: '^[A-Za-z0-9-]+$' },
  { name: 'Trello',        category: 'tech', url: 'https://trello.com/u/{u}', probe: 'https://trello.com/1/Members/{u}', check: 'status' }
];
