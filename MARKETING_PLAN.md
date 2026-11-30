# CheatTrace Marketing Plan

Goal: more visitors, more Profile Check requests (`/profile-check.html`) and more contact form or email inquiries (`admin@cheattrace.com`).

Ground rules for everything in this plan:
- Public data only. No hacking, no phone or account access, no location tracking, no spyware. Never write copy that suggests covert access.
- Ad copy never uses: spy, track, tracking, hack, catch them, secretly, read their messages, see their texts, GPS, phone access, cheater app.
- Ads must not suggest we know something personal about the viewer. Write "Worried about a relationship?" and not "Is your husband cheating on you?". Google and Meta both treat the second style as a personal attributes violation.
- Never show invented results, invented numbers or invented reviews.
- "Licensed investigator": in the US, licences are issued by states, so show the state and licence number wherever you use the phrase. The UK has no PI licence in force yet, so UK pages and UK ads should say "professional investigator" instead.

---

## 1. Quick audit: top 10 issues

Found by reviewing `index.html`, `profile-check.html`, `thanks.html`, `terms.html`, the 4 blog posts and the VERA prompt (as of commit `5473d62`).

| # | Issue | Why it hurts | Fix |
|---|---|---|---|
| 1 | **The homepage contact form fires no conversion.** It posts to Formspree and shows an inline message. Only Profile Check and the VERA chat lead fire the Google Ads conversion, and both use the same label (`8TJMCLSEzMUcEPGQvolE`). | Google Ads cannot see contact form leads, and you cannot tell Profile Check leads from VERA leads. Smart bidding optimises on half the data. | Create 3 separate conversion actions in Google Ads: `profile_check_request`, `contact_form`, `vera_lead`. Fire the contact one inside the form's `if (r.ok)` block. Give each its own label. |
| 2 | **No Google Analytics 4 at all**, and the 4 blog pages load no Google tag. Two different Ads accounts (`AW-18273503345`, `AW-18296457972`) are configured on some pages. | You cannot see traffic sources, landing pages or blog performance, and remarketing misses blog readers. | Create one GA4 property, add the same `gtag` snippet (GA4 ID plus the Ads ID you actually bid with) to every public page including `/blog/*`. Link GA4 to Google Ads. Remove the unused Ads ID. |
| 3 | **No `sitemap.xml`, no canonical tags, no Open Graph tags, no structured data, no favicon.** `cheattrace.com` redirects to `www.cheattrace.com`. | Slower indexing, duplicate URL risk, ugly link previews on WhatsApp, iMessage and social, no rich results. | Add `/sitemap.xml` listing every public page with `www` URLs, reference it in `robots.txt`, add `<link rel="canonical" href="https://www.cheattrace.com/...">` per page, add OG title, description and image, add `ProfessionalService` and `FAQPage` JSON-LD, add a favicon. |
| 4 | **The homepage H1 has no search terms.** "We Help You Uncover the Truth When It Matters Most" tells Google nothing. | The homepage is your strongest page but does not rank for "private investigator for infidelity" or similar. | H1: "Confidential Relationship and Online Dating Checks". Move the brand line underneath as the subheadline. |
| 5 | **Page weight.** 13 hero and section images are hot-linked from Unsplash at 1600px wide (about 140KB each, roughly 1.8MB total), none are lazy loaded, and two Google Font families block rendering. | Slow first load on mobile data hurts ad Quality Score, bounce rate and Core Web Vitals. | Self-host the images as WebP at 1200px or less (60 to 120KB), add `loading="lazy"` to everything below the fold, add `<link rel="preconnect">` for fonts or switch body text to a system font stack. Target an LCP under 2.5s on mobile in PageSpeed Insights. |
| 6 | **Too many competing CTAs.** The hero alone has "Get Confidential Help", "Request a Profile Check" and "See What We Do", and lower down there are "Contact Us Now", "Get Confidential Assistance", "Describe your situation" and the VERA bubble. | Choice overload lowers clicks on the action you most want. | One primary button everywhere: "Request a confidential check" pointing to `/profile-check.html`. One secondary text link: "Prefer to talk first? Contact us". Keep VERA. |
| 7 | **Weak trust signals.** The proof strip says "Results-Driven" and "Worldwide Coverage" but there is no named investigator, licence number, business address, review source or response-time promise near the CTAs. | Visitors with relationship worries are anxious and need to know a real, accountable person will handle it. | Add a trust bar under the hero: investigator name and photo, "Licensed in [State], licence #[number]", "Working since 2021", "Reply within 24 hours", "Confidential, public data only". Start collecting real reviews on Google Business Profile and Trustpilot and show the live rating only once you have real reviews. |
| 8 | **The blog does not convert.** Three of the 4 posts never link to Profile Check, each ends in "Chat with VERA now" (VERA is not loaded on blog pages, so the link just sends people to the homepage), each has a duplicated date line, and there is no nav or related posts. | Blog readers are high-intent but have no clear next step. | Add a CTA box at the end and a short one mid-article pointing to `/profile-check.html`, add the site nav, remove the duplicate date line, add "Related articles", and load VERA on blog pages or change the button to "Request a confidential check". |
| 9 | **Titles and meta descriptions are generic or too long.** The homepage title is 82 characters and gets cut off, the blog titles lead with the brand rather than the search term, "Thank You" and "Terms" use em dashes, and `thanks.html` is indexable. | Lower click-through from search results, and the wrong pages compete for search terms. | Use the ready-to-paste titles and descriptions in Section 2. Add `noindex` to `thanks.html`. |
| 10 | **Mixed messages about Profile Check.** VERA's prompt still says "offer Profile Check for a fast, low-cost start", but the page is now a free request form. The "Digital Infidelity" post title leads with "WhatsApp, iMessage & Hidden Apps", which reads close to message access and is risky as an ad landing page. | Inconsistent claims reduce trust and can trigger ad disapprovals if Google reviews the destination. | Change the VERA line to "offer Profile Check, a free confidential request". Retitle the post (see Section 2) and do not use it as an ad landing page; send ads to the new landing pages in Section 3 instead. |

Also worth doing: the contact section has a commented-out phone placeholder. A real phone number (or a click-to-text number) next to the CTA usually lifts lead volume for local service businesses. Only add it if someone can answer it.

---

## 2. SEO

### 20 target search terms

US terms first, then UK. "New" means a landing page from Section 3 or an article from Section 5.

| # | Search term | Market | Page that should rank |
|---|---|---|---|
| 1 | is my partner cheating | US + UK | New: `/is-my-partner-cheating.html` |
| 2 | signs your partner is cheating | US + UK | `/blog/signs-of-cheating-2026.html` |
| 3 | how to tell if your boyfriend is cheating | US | New: `/is-my-partner-cheating.html` |
| 4 | private investigator for infidelity | US | `/` (homepage) |
| 5 | cheating spouse investigator | US | `/` (homepage) |
| 6 | check if someone is on dating apps | US + UK | New: `/dating-profile-check.html` |
| 7 | how to find out if someone has a dating profile | US + UK | New: `/dating-profile-check.html` |
| 8 | dating profile check | US + UK | New: `/dating-profile-check.html` |
| 9 | is my online match real | US + UK | New: `/verify-online-match.html` |
| 10 | catfish check | US + UK | New: `/verify-online-match.html` |
| 11 | background check before a first date | US | New: `/verify-online-match.html` |
| 12 | romance scam help | US + UK | New: `/romance-scam-help.html` |
| 13 | what to do if you've been scammed online dating | US + UK | New: `/romance-scam-help.html` |
| 14 | how investigators find out if someone is cheating | US + UK | `/blog/how-investigators-spot-cheating.html` |
| 15 | digital infidelity signs | US + UK | `/blog/digital-infidelity-guide.html` |
| 16 | private investigator infidelity UK | UK | `/` (homepage) plus a UK section |
| 17 | how to tell if your partner is cheating UK | UK | New: `/is-my-partner-cheating.html` |
| 18 | romance fraud help UK | UK | New: `/romance-scam-help.html` (mention Action Fraud) |
| 19 | report romance scam Action Fraud | UK | New blog: "How to report a romance scam in the UK and US" |
| 20 | confidential relationship investigation | US + UK | `/profile-check.html` |

Note: organic pages can use the word "cheating" because that is what people search for. Paid ads should not (see Section 7).

### Ready-to-paste titles and meta descriptions (existing pages)

Titles are 60 characters or fewer, descriptions 155 or fewer, so they show in full on Google.

**`/` (index.html)**
```html
<title>Confidential Relationship Checks and Investigations</title>
<meta name="description" content="Worried about a relationship or an online match? A licensed investigator reviews public data and contacts you within 24 hours. Free, confidential request.">
```

**`/profile-check.html`**
```html
<title>Request a Confidential Profile Check | CheatTrace</title>
<meta name="description" content="Tell us who you want checked. An investigator reviews public dating, social and web profiles by hand and contacts you within 24 hours. Free to request.">
```

**`/blog/signs-of-cheating-2026.html`**
```html
<title>Signs of Cheating in 2026: What Has Actually Changed</title>
<meta name="description" content="The signs of cheating have moved online. Here are the behaviour changes worth noticing in 2026, and when it makes sense to get a confidential check.">
```

**`/blog/how-investigators-spot-cheating.html`**
```html
<title>How Investigators Find Out If Someone Is Cheating</title>
<meta name="description" content="How professional investigators check infidelity concerns using public records and facts, not guesswork, and what that means if you are worried.">
```

**`/blog/digital-infidelity-guide.html`** (also change the H1 to match)
```html
<title>Digital Infidelity: Online Signs Worth Noticing (2026)</title>
<meta name="description" content="New dating profiles, hidden notifications, a sudden need for privacy. The online signs of infidelity, and the legal way to check public profiles.">
```

**`/blog/romance-scams-recovery.html`**
```html
<title>Romance Scam Recovery: What to Do Next | CheatTrace</title>
<meta name="description" content="Sent money to someone you met online? Here is what to do in the first 48 hours, who to report it to in the US and UK, and how tracing can help.">
```

**`/terms.html`**
```html
<title>Terms and Privacy | CheatTrace</title>
<meta name="description" content="How CheatTrace handles Profile Check requests, what we collect, how long we keep it and your rights. Public data only, never shared or sold.">
```

**`/thanks.html`** (keep it out of search)
```html
<title>Thank You | CheatTrace</title>
<meta name="robots" content="noindex">
```

`/report.html`, `/admin.html` and `/client-portals/` are already blocked in `robots.txt` and served with `noindex`; leave them as they are.

### Titles for the new pages (Section 3)

```html
<title>Is My Partner Cheating? A Calm, Confidential Next Step</title>
<meta name="description" content="Something feels off and you want facts, not guesses. Learn the signs that matter and request a confidential check of public profiles. Free to request.">

<title>Dating Profile Check: Is Someone on Dating Apps?</title>
<meta name="description" content="Find out if someone has a public dating or social profile. An investigator checks public sources by hand and contacts you within 24 hours.">

<title>Romance Scam Help: What to Do Now | CheatTrace</title>
<meta name="description" content="Think you have met a romance scammer? Steps to protect yourself today, where to report it in the US and UK, and confidential help from an investigator.">

<title>Is My Online Match Real? Verify Before You Meet</title>
<meta name="description" content="Check that the person you met online is who they say they are. Public data only, handled by an investigator, reply within 24 hours. Free to request.">
```

---

## 3. New landing pages

Build each page from the `profile-check.html` layout (same nav, dark theme, footer), one H1, one primary CTA repeated 3 times, and a `FAQPage` JSON-LD block that copies the FAQ. Every primary button links to `/profile-check.html`.

### 3.1 `/is-my-partner-cheating.html`

**Headline (H1):** Something feels off. You deserve a clear answer.

**Subheadline:** A licensed investigator can check public profiles and public records for you, confidentially, and talk you through what they find. No hacking, no account access, no guesswork.

**[Request a confidential check]** (button to `/profile-check.html`)

**Section: You are not overreacting by wanting facts**
Most people who reach out to us have spent weeks going back and forth. A changed routine, a phone that is suddenly always face down, a new interest in privacy. None of these prove anything alone. What helps is replacing the guessing with facts you can rely on.

**Section: Signs worth paying attention to**
- A sudden change in routine that does not have a clear explanation
- New protectiveness over a phone or laptop
- Emotional distance or more arguments without an obvious reason
- New or reactivated social or dating profiles
- Stories that change when you ask simple questions

One sign on its own is rarely enough. Several together, over time, is when people usually decide to get a second opinion.

**Section: What a Profile Check does**
1. You tell us their first name, age and where they live, plus how to reach you.
2. An investigator reviews public dating profiles, social profiles and public web pages by hand.
3. We contact you within 24 hours, by email or text message, and talk you through what was found and your options.

**Section: What we never do**
We never hack, log in to or access anyone's accounts or phone, never track anyone's location and never use spyware. Everything we check is information anyone could see publicly. That keeps you on the right side of the law, and it means what we find can actually be relied on.

**Section: Why people choose CheatTrace**
- A real, licensed investigator handles your request (show name, state and licence number here)
- Confidential from the first message. We never contact the person you want checked
- Free to request. Any further work is agreed with you before it starts
- Working with clients since 2021

**FAQ**
- **Will they find out I asked?** No. We never contact the person you want checked, and we only look at public information.
- **What if nothing is found?** Then you have that answer too. We will tell you honestly what we could and could not check. Finding nothing does not always prove nothing exists, and we will explain why.
- **Is this legal?** Yes. We only use publicly available information and what you choose to share with us.
- **How much does it cost?** Sending a request is free. If you want further work, such as a written report or a full investigation, we agree the scope and any fee with you first.
- **How fast will I hear back?** Within 24 hours, by email or text message, whichever you choose.

**Closing CTA block:** You do not have to keep guessing. **[Request a confidential check]** **Prefer to talk first? [Contact us](/#contact)**

### 3.2 `/dating-profile-check.html`

**Headline (H1):** Find out if someone has a public dating profile

**Subheadline:** An investigator checks public dating and social profiles by hand, then contacts you within 24 hours. Confidential, public data only.

**[Start a dating profile check]** (to `/profile-check.html`)

**Section: Why people ask for this**
Maybe a friend saw a profile that looked familiar. Maybe you just met someone and want to know they are who they say they are. Either way, checking dating apps yourself means making accounts, swiping and wondering if you missed something. We do the careful part for you.

**Section: What we check**
- Public dating profiles that can be seen without logging in
- Public social media profiles
- Public web pages that mention the details you give us

**Section: What we cannot check (and will tell you)**
Many dating apps, such as Hinge and Bumble, have no public profile pages, so nobody can search them from the outside. We will always tell you what we could check and what we could not. We never create fake accounts to look around, and we never access anyone's account.

**Section: How it works**
1. Their first name, age and location, plus how to reach you. About one minute.
2. An investigator reviews public sources by hand.
3. We contact you within 24 hours by email or text message.

**FAQ**
- **Do you need their username or photo?** No. First name, age and location are enough to start. If you have more, add it to the message box.
- **Will the person know?** No. We never contact them and only look at public information.
- **Which apps do you cover?** Any platform with public profile pages. We will explain exactly what was and was not possible for your case.
- **Is it free?** Sending a request is free. Any further work is agreed with you before it starts.

**Closing CTA:** **[Start a dating profile check]** Or email admin@cheattrace.com.

### 3.3 `/romance-scam-help.html`

**Headline (H1):** Worried you have met a romance scammer?

**Subheadline:** Here is what to do right now, and how an investigator can check who you are really talking to. Confidential and judgement-free.

**[Check the person I am talking to]** (to `/profile-check.html`)

**Section: Do these 4 things today**
1. Stop sending money, gift cards or crypto, even if they promise to pay it back.
2. Save everything: messages, profile links, payment receipts, wallet addresses.
3. Tell your bank or card provider straight away. Some payments can be stopped or disputed.
4. Report it: in the US to the FBI at ic3.gov and the FTC at reportfraud.ftc.gov; in the UK to Action Fraud (actionfraud.police.uk) and your bank.

**Section: Common signs**
- They profess strong feelings very quickly
- They can never video call, or the video always fails
- There is always an emergency that needs money
- They push you to move to a private messaging app
- They pitch you a "guaranteed" investment, often crypto

**Section: How CheatTrace can help**
- Check whether the person's name, photos and story match anything in public sources
- Trace crypto payments through public blockchain records
- Organise your evidence so it is ready for the police, your bank or the platform
We are honest about recovery: nobody can guarantee getting money back, and anyone who promises that, especially for an upfront fee, may be a second scam.

**FAQ**
- **I feel embarrassed. Is that normal?** Completely. These scams are run by professionals and catch careful, intelligent people every day. We do not judge.
- **Can you get my money back?** We cannot promise that, and you should be wary of anyone who does. We can help you build a clear case for your bank, the platform and the police, which gives you the best chance.
- **Is it free to ask?** Yes. Sending a request is free and any further work is agreed with you first.
- **Will the scammer know?** No. We never contact them.

**Closing CTA:** **[Check the person I am talking to]** **Already sent money? [Contact us](/#contact)**

### 3.4 `/verify-online-match.html`

**Headline (H1):** Is your online match really who they say they are?

**Subheadline:** A quick, confidential check of public profiles before you meet or get more involved. Handled by a real investigator, reply within 24 hours.

**[Verify my match]** (to `/profile-check.html`)

**Section: Before a first date, a little checking is smart**
Fake profiles, stolen photos and invented backgrounds are common on dating apps. A short check of public information can give you peace of mind, or a good reason to slow down.

**Section: What we look at**
- Whether their name, age and location line up with public profiles
- Public social media and public web mentions
- Whether anything public contradicts the story you have been told

**Section: Safe dating basics, whatever we find**
- Meet in a public place and tell a friend where you are going
- Arrange your own transport
- Never send money to someone you have not met

**FAQ**
- **Is it weird to check someone?** Not at all. Checking public information before meeting a stranger is a common safety step.
- **What do you need from me?** Their first name, age and location, and how to reach you.
- **Will they find out?** No. We never contact them.
- **Is it free?** Sending a request is free.

**Closing CTA:** **[Verify my match]**

---

## 4. CTA wording: 10 policy-safe options

All link to `/profile-check.html` unless noted.

1. Request a confidential check
2. Get a clear answer, confidentially
3. Talk to an investigator
4. Start a free, confidential request
5. Check a dating profile
6. Verify my match
7. Get peace of mind
8. Ask an investigator for help
9. Prefer to talk first? Contact us (to `/#contact`)
10. Send a confidential message (to `/#contact` or `mailto:admin@cheattrace.com`)

Use 1 as the primary button site-wide, 5 or 6 on the dating pages, and 9 as the secondary link.

---

## 5. Blog plan: 12 articles in posting order

Post one per week. Each article ends with the CTA box from Section 1, item 8, and links to the matching landing page.

| # | Title | Angle | Target keyword |
|---|---|---|---|
| 1 | Is My Partner Cheating? 9 Signs That Actually Matter | Calm checklist that separates real warning signs from normal changes, links to the landing page | is my partner cheating |
| 2 | How to Find Out if Someone Has a Dating Profile (Legally) | What anyone can check from the outside, what cannot be checked, and why fake accounts are a bad idea | find out if someone has a dating profile |
| 3 | How to Report a Romance Scam in the US and UK | Step-by-step reporting guide: IC3, FTC, Action Fraud, banks and platforms | report romance scam |
| 4 | Catfish Check: 7 Ways to Tell if an Online Match Is Real | Practical checks before a first date, with a soft CTA to Verify my match | catfish check |
| 5 | What a Private Investigator Can and Cannot Legally Do | Builds trust by being upfront about limits; contrasts with spyware myths | what can a private investigator legally do |
| 6 | Micro-Cheating: Where Is the Line? | Explainer that attracts relationship-advice traffic, links to post 1 | micro cheating |
| 7 | Crypto Romance Scams: How "Pig Butchering" Works | How the scam unfolds, the red flags, and what blockchain tracing can and cannot do | pig butchering scam |
| 8 | Should I Confront My Partner? How to Prepare for the Conversation | Advice on a calm conversation, including getting facts first | should I confront my partner |
| 9 | Background Check Before a First Date: What Is Reasonable | Safety-first view, US and UK differences | background check before a date |
| 10 | Why Spy Apps Are a Bad Idea (and Often Illegal) | Explains the legal risks of phone monitoring and offers the legal alternative. Good for trust and for searches from people about to make a mistake | is it legal to put a spy app on my partner's phone |
| 11 | Emotional Affairs: Signs, Causes and What to Do Next | Broad relationship query, gentle CTA | emotional affair signs |
| 12 | Hiring a Private Investigator in the UK: What to Expect | UK-specific guide covering cost questions and what to ask, positioning CheatTrace as transparent | private investigator UK |

Article 10 targets a search term we never use in ads. The article itself argues against spy apps, which is policy-safe and builds trust. Do not use it as an ad landing page.

---

## 6. TikTok and Instagram

Tone: calm, supportive, never mocking anyone, never "exposing" a real person. Use fictional names on screen. Put "Dramatization" on any acted scene. Link in bio: `/profile-check.html` with UTM tags (Section 8).

Default hashtags (rotate 4 to 6 per post): #relationshipadvice #datingadvice #onlinedating #datingsafety #trustissues #relationshiptips #romancescam #scamawareness #catfish #datingapps #peaceofmind #privateinvestigator

### 30-day content plan

| Day | Post idea | Hook line | Caption | Hashtags | CTA |
|---|---|---|---|---|---|
| 1 | Intro: who we are | "What a real investigator does (it's not what you think)" | Public data, real people, no hacking. Here is how we help. | #privateinvestigator #relationshipadvice #peaceofmind | Link in bio |
| 2 | Myth vs fact | "No, investigators don't hack phones" | We never access accounts or phones. Here is what we actually check. | #privateinvestigator #datingsafety #relationshiptips | Save this |
| 3 | Signs checklist (carousel) | "5 changes worth noticing, and 3 that aren't" | One sign means little. Patterns matter. | #relationshipadvice #trustissues #relationshiptips | Read more, link in bio |
| 4 | Catfish red flags | "If they can never video call, read this" | 6 signs your match may not be real. | #catfish #onlinedating #datingsafety | Verify my match, link in bio |
| 5 | Process walkthrough | "What happens after you send a Profile Check request" | Request, investigator review, we contact you within 24 hours. | #peaceofmind #datingapps #privateinvestigator | Request a confidential check |
| 6 | Romance scam story (fictional) | "She sent $4,000 before she noticed this" | Dramatization. The sign she missed, and what to do instead. | #romancescam #scamawareness #onlinedating | Save and share |
| 7 | Q&A sticker roundup | "You asked: will they know I checked?" | No. We never contact the person. | #relationshipadvice #datingsafety | Ask us anything |
| 8 | Safe first date tips | "4 things to do before any first date" | Small steps, big peace of mind. | #datingsafety #firstdate #onlinedating | Verify my match |
| 9 | What public data means | "What 'public data only' actually means" | If anyone could see it while logged out, it is public. | #privateinvestigator #datingapps | Link in bio |
| 10 | Emotional support | "If you're up at 2am checking their profile, this is for you" | You deserve facts, not spirals. | #trustissues #relationshipadvice #mentalhealth | Talk to an investigator |
| 11 | Crypto scam explainer | "The 'guaranteed investment' line is the scam" | How crypto romance scams work. | #romancescam #cryptoscam #scamawareness | Check the person you're talking to |
| 12 | Behind the scenes (no client data) | "A day of desk research, minus the drama" | Real investigations are careful and boring. That's the point. | #privateinvestigator #behindthescenes | Link in bio |
| 13 | Dating apps you can't search | "Why nobody can search Hinge from the outside" | Honest limits matter. | #datingapps #onlinedating | Check a dating profile |
| 14 | Week recap carousel | "3 things we wish everyone knew about online dating" | Save this for later. | #datingadvice #datingsafety | Link in bio |
| 15 | Spy apps warning | "Before you install that app on their phone, watch this" | It can be illegal, and the evidence is often unusable. There is a legal way. | #relationshipadvice #privacy | Get peace of mind |
| 16 | Conversation prep | "How to bring it up without a fight" | Facts first, calm second. | #relationshiptips #communication | Read the guide, link in bio |
| 17 | Scam reporting how-to | "Scammed? Report it here (US and UK)" | IC3, FTC, Action Fraud and your bank. | #romancescam #scamawareness | Save this |
| 18 | Fictional overlay ad (Script 4) | "Request sent. Here's what happens next" | Dramatization, fictional names. | #peaceofmind #datingapps | Request a confidential check |
| 19 | FAQ: cost | "Is it free to ask for a check?" | Yes. Any further work is agreed first. | #privateinvestigator #relationshipadvice | Link in bio |
| 20 | Micro-cheating explainer | "Is liking their ex's photos micro-cheating?" | Where people draw the line. | #microcheating #relationshipadvice | Comment your view |
| 21 | Stitch or duet with a dating-safety creator | "Adding one step to this advice" | Respectful add-on, credit the creator. | #datingsafety #onlinedating | Verify my match |
| 22 | Stolen photo warning | "Their photos might belong to someone else" | Why reverse checks matter and what to do. | #catfish #datingsafety | Verify my match |
| 23 | Investigator values | "3 things we'll never do for a client" | Hack, track, or invent results. | #privateinvestigator #ethics | Link in bio |
| 24 | "Nothing found" honesty | "Sometimes we find nothing. Here's why that matters" | No made-up results, ever. | #peaceofmind #relationshipadvice | Request a confidential check |
| 25 | Text-message option | "Prefer a text over a call? You can choose" | Email or text message, your choice. | #privacy #peaceofmind | Request a confidential check |
| 26 | UK-specific post | "In the UK? Here's who to call if you've been scammed" | Action Fraud and your bank first. | #ukscams #romancescam | Save and share |
| 27 | Myth vs fact 2 | "No, we can't read anyone's messages, and nobody legally can" | Here is what can legally be checked. | #privateinvestigator #privacy | Link in bio |
| 28 | Testimonial-style (only if real and with permission) | "What a client said after their check" | Real words, shared with permission, no identifying details. | #peaceofmind #relationshipadvice | Request a confidential check |
| 29 | Live Q&A | "Ask a private investigator anything (legal questions only)" | Live tonight. | #privateinvestigator #askme | Join live |
| 30 | Month recap and pinned explainer | "Everything you need to know about a Profile Check in 45 seconds" | Pin this. | #peaceofmind #datingsafety #relationshipadvice | Request a confidential check |

If you do not have a real, permitted client quote for Day 28, swap in another myth vs fact post. Never invent a testimonial.

### 5 short video scripts

**Script 1: "What we never do" (20 seconds, talking head)**
- 0 to 3s, on screen: "Things a real investigator will never do". VO: "Here's what a real investigator will never do for you."
- 3 to 12s, three quick text pops: "Hack a phone", "Log in to someone's account", "Track someone's location". VO: "We don't hack phones. We don't log in to accounts. We don't track anyone."
- 12 to 17s, on screen: "Public data. Real people. Honest answers." VO: "We check what's public, carefully, and we tell you the truth, even if it's nothing."
- 17 to 20s, on screen: "Request a confidential check. Link in bio." VO: "Free to request. We reply within 24 hours."

**Script 2: "The 2am spiral" (25 seconds, acted, labelled Dramatization)**
- 0 to 3s: dark room, phone light on a face. On screen: "Dramatization". Text: "It's 2am and you're checking their profile again."
- 3 to 10s: VO: "If you keep going back and forth, you're not crazy. You just don't have facts yet."
- 10 to 18s: cut to calm daylight, laptop open on the Profile Check form. VO: "A Profile Check lets a real investigator review public profiles for you. No hacking, no snooping on their phone."
- 18 to 25s: on screen: "Facts, not spirals. Link in bio." VO: "Free to request. We'll contact you within 24 hours."

**Script 3: "Romance scam red flags" (30 seconds, list format)**
- 0 to 3s, hook text: "If your online match says this, slow down". VO: same.
- 3 to 22s, five text cards with VO: "Can't video call." "Big feelings, fast." "Always an emergency." "Wants gift cards or crypto." "A guaranteed investment."
- 22 to 27s: VO: "If you've already sent money, call your bank and report it today."
- 27 to 30s, on screen: "Check who you're talking to. Link in bio."

**Script 4: honest "profile found" style overlay ad (20 seconds)**
This uses the visual style of notification pop-ups people associate with "profile found" ads, but shows the real process and never shows a fake match.
- 0 to 2s: person on a sofa, phone in hand. On screen, top corner, small and always visible: "Dramatization. Fictional names."
- 2 to 5s, pop-up overlay 1 (green tick): "Profile Check request sent: Jordan, 31, Austin TX". VO: "I finally stopped guessing."
- 5 to 9s, pop-up 2: "An investigator is reviewing public profiles and web pages". VO: "A real person checks public profiles. No hacking, nothing hidden."
- 9 to 13s, pop-up 3: "Your investigator will contact you within 24 hours (text message)". VO: "And they text me back with what they actually found."
- 13 to 17s, pop-up 4: "Could be something. Could be nothing. Either way, you'll know." Small text under it: "We never show made-up results."
- 17 to 20s, end card: "Request a confidential check. cheattrace.com". VO: "Free to request."

**Script 5: "Before your first date" (18 seconds, upbeat)**
- 0 to 3s, hook: "Doing this before every first date". VO: same.
- 3 to 13s, quick cuts with text: "Video call first", "Meet somewhere public", "Tell a friend", "Check they're who they say they are". VO reads each.
- 13 to 18s, on screen: "Verify your match. Link in bio." VO: "Public data only, handled by a real investigator."

---

## 7. Paid ads

### Policy checklist (read before every new ad)

- **Banned words:** spy, track, tracking, hack, catch, cheater, secretly, read messages, see texts, phone access, GPS, password.
- **No implied personal knowledge:** avoid "your husband", "your wife" or "your partner is". Use "a relationship", "someone you met online", or "someone you know".
- **Landing pages:** send ads to the new landing pages or `/profile-check.html`. Never send them to the "Digital Infidelity" blog post. Make sure every landing page says "Public data only. No hacking, no account access."
- **Keywords:** avoid bidding on "cheating" keywords, which are most likely to trigger the "Enabling Dishonest Behaviour" review. Bid on "dating profile check", "verify online match", "romance scam help", "private investigator [city]" and "relationship investigator".
- **Negative keywords (add to every campaign):** spy, spyware, app, hack, hacking, track, tracker, tracking, gps, location, phone, password, whatsapp, read messages, text messages, imessage, monitor, keylogger, free, crack, apk.

### Google Ads: 5 ad sets

Headlines are 30 characters or fewer and descriptions 90 or fewer (checked).

| Ad set | Headlines (3) | Descriptions (2) |
|---|---|---|
| 1. Profile Check (brand and general) | Confidential Profile Checks / Talk to an Investigator / Free Request, Reply in 24h | A real investigator reviews public profiles by hand. Confidential and free to request. / Public data only. We contact you within 24 hours by email or text. Start today. |
| 2. Dating profile check | Dating Profile Check / See Public Dating Profiles / Handled by an Investigator | Find out if someone has a public dating or social profile. Confidential, public data only. / Tell us who and how to reach you. An investigator replies within 24 hours. |
| 3. Verify an online match | Is Your Online Match Real? / Verify Before You Meet / Peace of Mind Before a Date | Check that someone you met online is who they say they are. Public records only. / A quick, confidential check by a real investigator. Free to request today. |
| 4. Romance scam help | Romance Scam Support / Talk to a Fraud Investigator / Confidential, No Judgement | Worried about someone you met online? Get confidential help from an investigator. / We help organise evidence for banks and police. No recovery guarantees, just honesty. |
| 5. Relationship concerns (no cheating keywords) | Relationship Concerns? / Facts, Not Guesswork / Confidential Investigator | Get clarity with a confidential check of public information. Free to request. / A licensed investigator reviews public data and contacts you within 24 hours. |

For UK campaigns, replace "licensed investigator" with "professional investigator" (ad set 5, description 2).

Sitelinks: "How It Works", "What We Never Do", "Romance Scam Help", "Contact Us". Callouts: "Public Data Only", "Reply Within 24 Hours", "Free to Request", "Confidential".

### TikTok ads: 3 concepts

**Concept 1: "What we never do"**
Script 1 cut to 15 seconds. Talking head, text pops of what we never do, ending on "Public data. Honest answers." CTA button: Learn More, to `/profile-check.html`. Targeting: age 25 to 54, US and UK, interests in relationships and self-improvement. No relationship-status targeting.

**Concept 2: "Before your first date"**
Script 5 in upbeat, creator style. Positioned as dating safety rather than suspicion, which is the most policy-safe angle and appeals to a wider audience. CTA: Learn More, to `/verify-online-match.html`.

**Concept 3: "Request sent" overlay (honest)**
Script 4 with "Dramatization. Fictional names." visible the whole time and the line "We never show made-up results." No match counts or fake screenshots of real apps. CTA: Sign Up, to `/profile-check.html`.

TikTok-specific notes: avoid before-and-after framing and fear-heavy hooks, keep the disclaimers on screen for the full duration, and do not show real dating app interfaces or logos.

---

## 8. Tracking

### Set up once

1. **GA4:** create a property, install the tag on every public page (including the blog), and link it to Google Ads.
2. **Conversion actions** (Google Ads, plus GA4 key events with the same names):
   - `profile_check_request`: already fires on the thank-you screen of `/profile-check.html`. Give it its own label.
   - `contact_form`: add to the `if (r.ok)` branch of the homepage contact form.
   - `vera_lead`: already fires in the VERA lead card. Give it its own label.
   - `email_click`: fire on clicks to `mailto:admin@cheattrace.com`. Make it a secondary conversion so bidding does not optimise on it.
3. **UTM tags** on every social and bio link, for example `https://www.cheattrace.com/profile-check.html?utm_source=tiktok&utm_medium=social&utm_campaign=organic_bio`. Use `utm_source=instagram` for Instagram, and `utm_medium=paid` for ads.
4. **Search Console:** verify `www.cheattrace.com`, submit `/sitemap.xml`, and link it to GA4.
5. **Cross-check:** the admin page (`/admin.html`, Leads tab) is your source of truth for request counts. If Google's numbers disagree a lot with admin, the tag is broken.

### What to measure every week

Fill this in every Monday for the previous week:

| Metric | Where to find it | Note |
|---|---|---|
| Sessions | GA4, Reports, Acquisition, Traffic acquisition | Total, then split by channel |
| Organic search clicks | Search Console, Performance | Track the 20 target terms |
| Profile Check requests | Admin Leads tab (count) and GA4 key event `profile_check_request` | Admin is the true count |
| Contact form inquiries | GA4 key event `contact_form`, plus the Formspree inbox | |
| VERA leads | GA4 key event `vera_lead` | |
| Conversion rate | (requests + contact forms + VERA leads) / sessions | Also calculate per landing page |
| Cost per lead | Google Ads, Campaigns, Cost / Conversions | Only primary conversions |
| Lead to contacted rate | Admin: Contacted tab / Leads received | Shows whether follow-up is keeping up |
| Ad disapprovals | Google Ads, Policy manager | Should be zero |

### How to read it

- **GA4, Traffic acquisition:** compare channels on "Key events" and "Session key event rate". A channel that sends lots of sessions but few key events needs a better landing page or better targeting.
- **GA4, Pages and screens:** look at the views and key events for each landing page. If a page gets traffic but has a conversion rate well below the others, test a new headline or move the CTA higher.
- **GA4, Explore, Funnel exploration:** build a funnel of landing page, then `/profile-check.html`, then `profile_check_request`. A big drop on `/profile-check.html` points to a form problem; run the health check in admin and test the form on mobile.
- **Google Ads, Search terms:** review every week. Add anything about spying, apps, phones or "free" as a negative keyword straight away.
- **Google Ads, Keywords:** pause keywords with spend but no conversions after about 2 to 3 times your target cost per lead.
- **Google Ads, Policy manager:** if anything is limited or disapproved, read which policy is cited, fix the wording or landing page, and request a review. Do not just resubmit the same copy.
- **Baseline first:** do not judge the numbers until you have 2 to 3 weeks of clean data. After that, compare each week with the average of the previous 4 weeks, not with a single week.

### First 30 days: build order

1. Tracking fixes (GA4, separate conversions, contact form event, sitemap, canonical tags).
2. Titles and meta descriptions from Section 2, homepage H1, the single primary CTA and the trust bar.
3. Image compression and lazy loading.
4. Landing pages 3.1 and 3.2, then 3.3 and 3.4.
5. Blog CTA boxes, then start the weekly blog schedule.
6. Start the 30-day social plan in parallel, then launch Google Ads ad sets 1 to 3 once the landing pages and tracking are live.
