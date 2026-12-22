# New Horizon (formerly Legend AI)

A private AI workspace for Windows, Mac and Linux: offline by default, with your own cloud models if you want them.

| Model | What it is | Size | Memory | How users get it |
| --- | --- | --- | --- | --- |
| **New Horizon Mini** | PrismML Ternary Bonsai 2 2B (Qwen3.5 2B), 1.58-bit ternary (Apache 2.0) | 0.55 GB | 4 GB | Download in the app |
| **New Horizon** | Microsoft BitNet b1.58 2B4T, 1.58-bit (MIT) | 1.2 GB | 4 GB | Downloads the first time the app opens |
| **New Horizon Lite** | PrismML Ternary Bonsai 2 4B (Qwen3.5 4B), 1.58-bit ternary (Apache 2.0) | 1.2 GB | 4 GB | Download in the app |
| **New Horizon Plus** | TII Falcon3 10B Instruct, 1.58-bit (TII Falcon License) | 4.0 GB | 8 GB | Download in the app |
| **New Horizon Pro** | PrismML Ternary Bonsai 2 9B (Qwen3.5 9B), 1.58-bit ternary (Apache 2.0) | 2.6 GB | 8 GB | Download in the app |
| **New Horizon Ultra** | PrismML Ternary Bonsai 2.5 27B (Qwen3.8 27B), 1.58-bit ternary (Apache 2.0) | 7.7 GB | 16 GB | Download in the app |
| **New Horizon Coder** | The same file as Ultra, set up for writing and fixing code | (Ultra's) | 16 GB | Download in the app |
| **New Horizon Titan** | Qwen3.8 27B, 4-bit (Unsloth UD-Q4_K_M GGUF, Apache 2.0) | 16.6 GB | 32 GB | Download in the app |
| **New Horizon Qwen 4** (optional extra) | Qwen4 35B-A3B (Unsloth UD-IQ1_M / UD-IQ2_XXS / UD-IQ3_XXS / UD-IQ4_XS GGUF, Apache 2.0); the app offers the size for your memory | 22.3 / 23.4 / 28.7 / 32.0 GB | 16 / 20 / 24 / 32 GB | Download in the app (not part of Download all) |
| **New Horizon Qwen 4 Uncensored** (optional extra) | Qwen4 35B-A3B Heretic (synthetic0x, IQ2_M GGUF + its V2 adapter, Apache 2.0): Qwen 4 with its refusals removed | 24.1 GB | 16 GB | Download in the app (not part of Download all) |
| **Any model from Hugging Face** | Models → Search Hugging Face: any public GGUF model; the app shows the sizes that fit this computer | | | Download in the app |
| **New Horizon Imagine** (pictures, not chat) | Alibaba Tongyi Z-Image-Turbo 6B Q4_K + Qwen3-4B Q4_K_M text encoder + FLUX.1 VAE (Apache 2.0) | 6.7 GB | 8 GB | Download in the app (not part of Download all) |

Switch models from the menu at the top of the app (one click for downloaded models). The start screen
offers the one model recommended for this computer; **Download all** gets every model that fits this
computer's memory, one after another in the background, over 8 parallel connections per file
(~40 MB/s measured), with pause/resume and a SHA-256 check.
Servers without ranged downloads fall back to one connection. The small download line shows speed and time left,
and stays as "download stopped" with the reason if something goes wrong. Free space is checked first; a stalled
connection is reopened after 30 seconds; a download stopped by a lost connection resumes when the computer is back
online; a paused download can be discarded (Models panel).

**The workspace (0.8):** the sidebar has six sections, Chat, Projects, Knowledge, Workflows, Models and
Extensions, each a full page.
- **Cloud models with your own key** (Models → Cloud providers): OpenAI, Anthropic, Google Gemini, OpenRouter,
  Groq, Mistral, DeepSeek, Together, any OpenAI-compatible service, and Ollama or LM Studio on this computer.
  Keys go to the computer's password store and only to that provider. Choose which of its models to show, set
  their prices, test them, and set a monthly limit. Nothing changes until a provider is added.
- **Paste your keys** (Models → Cloud providers): several API keys at once, or a .env file's lines. Each key is
  recognized by how it starts (gsk_ Groq, sk-ant- Anthropic, sk-or- OpenRouter …) or by its name, tried with its
  service, and saved only if it works. For one key that reaches many services' models, add OpenRouter.
- **Routing** (model menu, or Models → Routing): Manual, Local first, Best quality, Budget or Automatic (rules:
  privacy, then pictures, length and tools, then how hard the question looks). Each answer says where it ran,
  why, and what it cost, with a Change button. Questions over a set price are shown first.
- **Privacy:** Local only for the whole app and for each project, enforced by the app (not only the page). A
  project's files and memory go to a cloud provider only after a yes for that project and provider. Share
  online, the API and Use in browser serve only the models on this computer.
- **Usage** (Models → Usage): tokens and cost per model and request, kept on this computer.
- **Projects:** a page each, with chats, instructions, files, tasks, activity, its own model if you like, and a
  memory of decisions, bugs, tasks and facts that the model proposes from the chats and you approve.
- **Knowledge:** search every chat, personal and project memory, project files and folders read with Ask a
  folder; edit or delete memory; import chats from ChatGPT and Claude exports.
- **Workflows:** saved steps (ask a model, write text, search the web, read files, use a plugin, wait for your
  OK, hand to Coder, save to a chat, file, project memory or clipboard), with history, retry from a failed
  step, export and import, and schedules (daily, weekdays, hourly while the app is open). Starters: Research,
  Documents to spreadsheet (one document at a time, so small models can do it), Summarize new files, Plan my
  day, Study guide, Notes to tasks and Coding.
- **Compare:** the same question to two models side by side (cloud, or this computer's and a cloud model),
  then one reviews the other, and either answer can be kept.
- **Long chats** are summarized instead of losing their start; the summary is shown and can be edited.
- **Offline? Still answered:** when a cloud model can't be reached, the model on this computer answers instead,
  and the answer says so (a switch in Models → Routing).
- **Private chats:** "Keep this chat on this computer" in a chat's menu: no cloud model answers it, whatever
  is picked. A lock marks it in the list.
- **Go anywhere** (Ctrl/⌘ K): find and open any chat, project, workflow, model or action by a few letters.
  **Saved prompts:** type `/` at the start of the message box; make your own under Knowledge → Prompts.
- **More from workflows:** start one when new files land in a folder, add a "Go on only if…" step (some words
  are there, or a model says yes), or make a workflow from a chat's questions (the chat's menu).
- **Long project files** send only the parts that match the question when they're too long to read at once.
- **Money under control:** a monthly budget for all cloud models together, a 30-day chart, and per-provider
  limits. Ollama or LM Studio running on the computer is found and added in one click.
- **Routing learns from you:** keep the better answer in Compare, and Automatic and Best quality lean toward
  the models you prefer.
- **Back up everything** (Knowledge): chats, projects, memory, workflows and prompts in one file, never keys;
  restoring on another computer adds what isn't there and changes nothing that is.
- **Pick up where you left off:** the start screen shows a workflow waiting for your OK, your project and
  your last chat.
- **Ask your knowledge:** one answer from your chats, memory, project files and folders, with numbered
  sources. Each project has its own Ask box, and workflows have an "Ask my knowledge" step.
- **Memory at three levels:** about you, for a project, and notes for one chat (its menu, or an answer's
  More). "Continue in a new chat" carries a long chat's summary over as the new chat's notes.
- **Your own routing rules** (Models → Routing): send code, math, writing, translation, questions with pictures
  or questions with your own words to the model you pick, or keep them on this computer.
- **Ask another model** under an answer, **Compare → Combine the best of both**, a price hint beside the model
  name, and a find box in the model menu when there are many cloud models.
- **Projects:** due dates on tasks (late and due-soon tasks show on the start screen), archive, starting points
  (Study, Writing, Research, Coding) and what cloud models cost on the project.
- **Workflows:** {{tasks}} and {{today}} in any step, a result's list saved as project tasks, and the Plan my day,
  Study guide and Notes to tasks templates.
- **Find in this chat** (Ctrl/⌘ F), the chat list grouped by Today, Yesterday and older, and Ctrl/⌘ 1-6 for
  the six sections.
- **Extensions:** the plugins running now and what plugins did lately (which plugin, when, and whether you
  allowed it; never what it was sent).
- **Usage by project**, and a "Get started" list on the start screen.
- **Ask my knowledge in a chat** (Tools menu): the answer comes from your other chats, memory, files, folders,
  saved answers and workflow results, with the sources it used listed under it.
- **Saved answers:** More → Save to Knowledge keeps a whole answer under Knowledge → Saved.
- **Run a workflow from the message box:** type `/` and its name, then what it starts with.
- **Projects:** "Bring in earlier chats" (each question brings the matching parts of the project's other chats),
  Save a report, sort and find, and drop files on a project's page to add them.
- **Export a chat as a web page** that opens in any browser, and Duplicate for workflows.
- **A model for one chat** (its menu), **Ask about this** (pick words in an answer to ask about them), and the
  time each message arrived.
- **Knowledge** keeps your earlier questions, and Knowledge → Chats moves, keeps here or deletes many chats at once.
- **Workflows:** a step can run once for each line of the one before ({{item}}), {{week}} lists this week's chats,
  and a Weekly review template.
- **Routing:** try a question to see which model would answer it (nothing is sent). **Test all** checks every
  cloud provider at once. A daily word when project tasks are due.
- **Recently deleted:** a deleted chat or project waits 30 days under Knowledge → Recently deleted, where it can be
  put back (a project with the chats that were in it) or deleted for good. In the app, not the browser version.
- **Name it from the chat** (chat menu) gives a chat a short name from what it's about.
- **Check this answer** (an answer's More menu): another model looks for mistakes, and its note stays folded
  under the answer.
- **Links are read:** with web search on, a question with a link brings the page's text (up to 2 public pages).
  A workflow can read a page too (Read a web page step; Watch a page sums it up only when it changed), and a
  project can keep a web page as a reference file and read it again later.
- **Word documents:** save an answer (More), a whole chat (chat menu), the canvas (Word) or a workflow's result
  (a save step with a .docx name) as a .docx with headings, lists, tables, links and code.
- **Slides:** More → Save as slides turns an answer into a PowerPoint deck (each heading starts a slide); the
  built-in /slides prompt asks for an answer shaped that way.
- **Practice partners** (start screen): a job interview, a conversation in another language, a debate, or
  teaching a topic back; the chat's notes keep the role. Templates for translating a document and essay feedback.
- **Weekly backups:** Knowledge → Choose a folder, and the same file as "Back up everything" goes there once a
  week (a USB stick or a synced folder works well); the newest five are kept.
- **The canvas for writing:** open it blank (Go anywhere → Write in the canvas) and ask for a first draft, or open
  a Word, text or Markdown file to edit; one-click Fix spelling and grammar, Shorter, Clearer, More formal; a word
  count; save as Word.
- **Math that looks like math:** formulas in answers ($…$, $$…$$) are drawn as real fractions, roots, matrices
  and boxed answers (KaTeX, offline), and Word files keep them as Word equations you can edit.
- **Graphs:** an answer can draw the graph of a function (y = x^2 - 3x + 2, sin x, 2|x - 3| + 1 and more) with
  the values under the pointer; the /graph prompt asks for a graph and its key features. Letters like a, h and k
  (y = a(x - h)^2 + k) become sliders: drag one to see what it does to the graph. Table of values lists y
  for x across the graph.
- **Flashcards that come back:** "Add to my review cards" under flashcards or a quiz, then Review flashcards
  (Go anywhere, Knowledge or the start screen) shows the cards that are due; Again, Hard, Good or Easy decides
  when each comes back (1, 3, 7, 16, 35, then 90 days).
- **Talk mode:** hands-free voice chat. Press Hands-free while listening (or Go anywhere → Talk mode): pause
  and it sends what you said, the answer is read aloud, and it listens again. Esc or the microphone ends it.
- **Rate answers:** Good and Not good under each answer; Automatic, Best quality and Local first lean toward
  the models you rate well (Models → Routing lists the counts).
- **Change this answer** (More, on the last answer): simpler, more detail, shorter, with an example, as steps,
  or for a 10-year-old. **Homework hints** is a practice partner that gives hints, not answers.
- **Plugins per project:** a project's page can turn plugins off for its chats.
- **Charts:** More → Chart this table draws an answer's table as bars, a line or a pie (Save picture); the /chart
  prompt asks for a chart block, drawn in the answer.
- **Check, then fix:** Check this answer can also check against the web (with web search on), and a note that
  found something can be sent back to fix the last answer.
- **Study plan** workflow: a day-by-day plan up to a test, added to a project's tasks with dates after you check it.
- **PDF pages:** longer PDFs are read with their page numbers, so answers can say which page.
- **Graphics card:** Models → On this computer shows it; with a dedicated card, Ollama or LM Studio can run bigger
  models on it, and New Horizon adds them.
- **Learn something new** (Projects or Go anywhere): pick a topic, a number of days and a level, and New Horizon
  plans a lesson a day as a project, each lesson a task on its day with Start lesson. Any task has Work on it.
- **Coming up** (Projects): the next 7 days of due tasks across projects, ticked off in place.
- **Record a lecture or meeting** (Go anywhere): up to 3 hours, written down on this computer as it goes (the
  sound isn't kept); then Make notes, attach it, open it in the canvas or save it as text.
- **Reading level** beside the canvas's word count, and unsent text in the message box is kept when the app closes.
- **What changed** (canvas): after New Horizon edits your writing, see the added and removed words against the
  version before. Attached files offer one-click Summarize, Make notes, Quiz me and slides.
- **Citations** (Go anywhere → Cite a web page, or a project's Sources): paste links and New Horizon reads the
  author, title, site and date from each page and writes MLA 9, APA 7 or Chicago entries you can fix by hand. Copy
  the list, save it as a Word document with hanging indents, or press **Cite** in the canvas to put "(Doe)" or
  "(Doe, 2024)" at the cursor and the Works Cited list at the end. Sources outside a project stay on this computer.
- **Focus sessions:** press Focus on a project's task (or Go anywhere → Start a focus session) for a 25, 45 or
  15 minute timer in the sidebar, then a 5-minute break. The end asks for attention with a soft sound, is written
  in the project's activity, and offers Mark done. Today's total shows under it, and it keeps running through a
  restart.
- **Check my math steps** (Go anywhere): write your work one step a line and New Horizon checks, on this
  computer and without a model, that each line means the same as the one before. Expressions are compared at
  numbers, and equations by their solutions, so a lost answer (dividing by x) or an added one (squaring both
  sides) is named. Ask why sends the step to the model for a hint, not the answer. When you ask a question with your
  work in it, the checker's finding goes with it, so even a small model doesn't miss the wrong step.
- **Math practice** (Go anywhere): precalculus problems made up on this computer and checked there as you answer:
  linear equations, quadratics by factoring, evaluating, composing and inverting functions, vertical and
  horizontal asymptotes, holes, exponential equations, logarithms, domains, unit-circle values (answered exactly,
  like √3/2), degrees and radians, the Remainder Theorem, rational zeros, arithmetic and geometric sequences,
  limits at a hole, binomial coefficients and average rates of change, or a mix. A wrong answer can be tried again,
  shown with how to get it, or taken to the chat for a hint that doesn't give it away.
- **Find literary devices** (Go anywhere): paste a poem or passage for similes, alliteration, anaphora, repetition,
  rhetorical questions and sound words, found by their patterns on this computer. What each one does is yours to say;
  Ask about them takes it to the chat as questions, not an analysis written for you.
- **Math tools** (the + menu and Go anywhere): every math tool that works without a model, in one list.
- **Checked math in chat**: a question that asks to solve an equation or inequality, a system, a limit, a binomial
  expansion or the mean (and so on) of a list of numbers carries the answer worked out on this computer, so the
  model can check its own working against it.
- **Conic sections** (Go anywhere): an equation in x and y, in general or standard form, put in standard form by
  completing the square, with the centre, radius, vertices, foci, asymptotes or directrix, and a graph.
- **Binomial theorem** (Go anywhere): (2x − 3)⁵, (x/2 + 1)³ or (a² − 2b)³ expanded exactly, with the row of
  Pascal's triangle and each term's C(n, k).
- **Sums (Σ)** (Go anywhere): add up an expression in k from a start to an end, exactly as a fraction when the
  terms are simple ones, or to ∞: geometric series exactly, the divergence test, and other series read from their
  partial sums (1/k² settles near 1.644934; 1/k keeps growing).
- **Growth and decay** (Go anywhere): compound interest, continuous growth (Pe^(rt)), half-life and doubling time;
  fill in all but one box and it works out that one (often the time, with logarithms), with the steps and a table.
- **Rate of change** (Go anywhere): f(x) and x = a (and b) for the average rate of change and secant line, the
  instantaneous rate (the tangent's slope, from the difference quotient) and the tangent line, corners, cusps and
  vertical tangents pointed out, and a graph of all three.
- **Limits** (Go anywhere): the limit of f(x) as x goes to a number (both sides, left or right) or to ±∞, read
  from values ever closer, with the table of values, exact answers like 1/2 or e, ±∞ or "does not exist", and
  whether f is continuous there. A careful numerical estimate, not an algebraic proof.
- **Polar and parametric graphs** (Go anywhere): r = f(θ) or x(t), y(t) drawn over a range, with a table of
  points; roses, circles, cardioids, limaçons and spirals are named; and a point changed between (r, θ) and (x, y).
- **Vectors** (Go anywhere): u and v as ⟨3, 4⟩, 3i + 4j, 1, 2, 3 or 5 ∠ 30° for magnitude (exact, like √14),
  direction, unit vector, u + v, u − v, the dot product, the angle between, projection, the cross product, and a
  drawing in 2D.
- **Complex numbers** (Go anywhere): z as 3 + 4i or 2 cis 30° for its modulus (exact, like 5√2), argument in
  degrees and radians (π/4), polar form, conjugate, a power by De Moivre and all nth roots; with w, also z + w, z − w,
  zw and z/w.
- **Matrices** (Go anywhere): type matrix A (and B if you like), one row per line, for the determinant, inverse,
  transpose, row-reduced form and rank, and A + B, A − B and AB, exactly with fractions.
- **Probability** (Go anywhere): n choose r and permutations as exact whole numbers; the binomial distribution
  (exactly, at most, at least k, with the mean and spread); the normal distribution (the chance between two values,
  z-scores, and the value at a percentile).
- **Describe data** (Go anywhere): paste a list of numbers for the mean, median, mode, range, quartiles and IQR,
  both standard deviations (sample and population), outliers by the 1.5 × IQR rule, and a box plot.
- **Logarithms** (Go anywhere): expand one log, like log₂(8x³/y) = 3 + 3log₂(x) − log₂(y), or condense a sum of
  logs into one, with the rules used; each answer is checked at many positive values on the computer.
- **Is it an identity?** (Go anywhere): two sides, like (1 − cos 2x)/2 = sin²x, compared at hundreds of values:
  very likely an identity, or not, with an x that shows it, and where either side isn't defined.
- **Solve a triangle** (Go anywhere): any three of the sides and angles, with at least one side, and New Horizon
  finds the rest with the Law of Sines or Cosines, both triangles in the ambiguous case (or why none fits), the area,
  perimeter and type, and a drawing to scale.
- **Systems of equations** (Go anywhere): two to four linear equations, solved exactly with fractions: one solution,
  none, or infinitely many written with a free variable.
- **Fit a line or curve to data** (Go anywhere): x, y pairs in, the best linear, quadratic and exponential fits out,
  with r², a prediction for any x (flagged when it's outside the data) and a graph of the points with the fit.
- **Sequences** (Go anywhere): type the first terms (3, 7, 11, 15) for the pattern (arithmetic, geometric,
  quadratic or Fibonacci-like), the nth-term formula, the next terms, any term, and the sum of the first n.
- **Polynomials** (Go anywhere): divide one by another (synthetic division and the Remainder Theorem for x - c,
  long division otherwise), and find the rational zeros with the Rational Zero Theorem, then factor. Exact fractions.
- **Solve an equation or inequality** (Go anywhere): like 2^x = 8 or (x - 1)(x + 2)/(x - 3) >= 0. Moves everything to one side, finds
  where it's zero or undefined, tests the sign in each piece and gives the answer in interval notation with the
  sign chart and a number line. Exponent and log answers come out exact (log₂ 10, (ln 5)/2, e²). On this computer, without a model; Ask how to solve it takes it to the chat.
- **Unit circle** (Go anywhere): drag the point or type an angle (150, 5pi/6, -45°) to see it in degrees and radians,
  its quadrant and reference angle, and sin, cos and tan, exact at multiples of 30° and 45°. Ask why sends it to the chat.
- **Your week** (Go anywhere): focus minutes, flashcards reviewed and practice problems for each of the last
  7 days, with how many days in a row you've studied. Counted on this computer only.
- **Study a function** (Go anywhere): type f(x) = (x^2 - 1)/(x - 2) and New Horizon works out its domain, zeros,
  y-intercept, holes, vertical, horizontal and slant asymptotes, end behaviour, turning points, where it goes up
  and down, and whether it's even or odd, with a graph. When it's a parent function moved and stretched
  (y = 2(x - 3)^2 + 1, √x, |x|, 1/x, bˣ, sine and cosine), it names the parent and each change in words. Found numerically on this computer, without a model; Ask
  how to find these asks the model to show the steps by hand. A question in the chat about one function's
  asymptotes, domain, zeros or turning points carries these facts to the model, so even a small one gets them right.
- **Outline** (canvas): the writing's headings and each paragraph's first sentence, with its length, worked out
  on this computer. Very long and one-sentence paragraphs are pointed out; pick one to jump there.
  For an essay of four or more paragraphs it takes the introduction's last sentence as the thesis and points out a body paragraph whose first sentence shares no idea word with it, and a conclusion that doesn't come back to it.
- **Style** (canvas): wordy phrases with the shorter way ("due to the fact that" → "because"), filler words,
  maybe-passive verbs, sentences over 40 words, a word used again close by, three sentences in a row that start
  the same way, and contractions in a long essay. In an essay that cites sources, a quote with no citation after
  it and a quote dropped in on its own are pointed out too, and words inside quotes are left alone. With a Works
  Cited list: an (Author page) citation with no entry, an entry never cited, and a list out of alphabetical order.
  Found on
  this computer, without a model; pick one to select it.
- **Read aloud** (canvas): hear your writing from the cursor, one sentence at a time, each selected as it's read,
  to catch what reading by eye misses. Select a part to hear only that. Uses the computer's own voice.
- **Check against a rubric** (canvas): paste the rubric and New Horizon reads your writing against each part,
  with a score in the rubric's terms, the words that show it (press to find them in the text) and one change to
  ask for. The rubric is kept with the project. It's New Horizon's reading, not a teacher's grade.
- **Due dates to a calendar:** a project's open tasks with due dates save as an .ics file for Google Calendar,
  Outlook or Apple Calendar, each with a reminder at 6 PM the evening before.
- **Recordings become text:** attach a lecture, meeting or voice memo (.mp3, .m4a, .wav and more) and the offline
  speech model writes it down with times (English; the speech model is the one the microphone uses).
- **Excel and PowerPoint files can be read:** attach a .xlsx or .pptx (or add one to a project, a workflow or a
  folder) and New Horizon reads its sheets or slides (with speaker notes).
- **Excel:** an answer's tables (More → Save the table as Excel) and workflow results (a save step named .xlsx).
- **Small things:** Copy keeps an answer's formatting for Word and email; each chat keeps its own unsent message;
  Go to a question (chat menu) jumps around a long chat; the chat menu shows what its cloud answers cost; saved
  prompts fill in {{today}} and {{time}}.
- **Let me know when it's done:** when an answer or a workflow finishes while you're in another window, the
  taskbar button or Dock icon asks for attention (Settings → General can turn it off).
- **A cloud model while the first model downloads:** a new install offers to add a cloud key, and routing (or a
  cloud model picked in the menu) answers until the model on this computer has started.

**Faster answers** (Ultra, Coder, Titan): an optional small extra download per model (a draft model, or
Titan's own multi-token-prediction head) that lets the model write sooner with the same answers
(speculative decoding). A switch on the model's card in the Models panel.

**Steady and easy to use:** only one copy of the app runs (opening it again shows the open window),
downloads check free space first and say so plainly when the disk is full, a crash of the app leaves a short
note in `crash-log.txt` in its data folder, and the whole app works from the keyboard (menus, panels, the +
button; every menu opens with Enter, Space or ↓, moves with the arrow keys and closes with Esc), reads finished answers to screen readers once, meets WCAG AA contrast in both themes and zooms with
Ctrl/⌘ + and -.

**Repeat protection:** every request carries settings against loops (llama.cpp's DRY sampling, or the
repeat penalty for the BitNet models), the engines start with the same defaults, and an answer that starts
repeating itself is stopped, trimmed to its first copy and shown with "Try again".

**Answers:** tables, nested lists, quotes, links (they open in your own browser and show their real web
address), math written as readable text, and code blocks with colours, Copy, Open and Wrap. Each model gets
the sampling settings from its own published model card (thinking and not thinking; the table with sources is
in docs/model-settings.md), also as the engine's and the API's defaults, and the engines keep what they already
read of a chat, so the next answer starts sooner. Pro gets a 32K context on 16 GB computers, Ultra and Coder on
24 GB (16K at their minimum, as the model list's memory numbers assume). A long chat drops its oldest messages in one step when it no longer
fits (and says so once), and an answer that hits its length limit says so.

**Modes**
- **Chat:** ask anything, attach a text file. Works with both models.
- **Workspace** (New Horizon Mini, Lite, Pro or Ultra): pick a folder; the AI lists, reads and searches files, writes files and
  runs commands. It asks before writing or running anything ("Allow / Always allow this session / Deny").
- **Plugins (0.7.0):** tools the AI can use, added with one click from the **Plugins** page (sidebar → More,
  or Settings → Tools and plugins): search by name, see what you have under **Yours**, switch each on or off.
  10 are built in (calculator, units, time zones, weather, currency, dictionary, notes, Wikipedia, read a web page,
  Plugin Maker), 17 more come from the catalog (files, git, memory, web search, YouTube transcripts,
  documents, Excel, papers, stocks, Notion, Linear, GitHub with a token you make on GitHub...) and **Search online** finds more in the official MCP
  Registry. Nothing to install: the app fetches its own Node.js and uv (pinned, SHA-256 checked) the first
  time a plugin needs one. **Plugin Maker** writes a new plugin from a sentence. Plugins work with every model
  that can use tools, models added from Hugging Face included.
- **Tools in chat (New Horizon Mini, Lite, Pro or Ultra):** the Tools menu next to the + button lets the AI use its own
  **terminal** (a side panel you can watch and type in; Ctrl/⌘ \` shows it), **Chrome** (your own browser
  through the New Horizon extension when it's connected, in a tab of its own; otherwise a separate window
  without your logins; needs Chrome or Edge and the internet)
  and your plugins. It asks before running a command, opening a page, clicking, typing or using a plugin.
  Terminal, Chrome and **Files** (the Workspace file tools, for the folder chosen there) start switched on.
- **New Horizon Coder** (model menu, under the models): a coding agent for a project folder. It reads the
  project (file tree, README, package files, a short map of the code), writes a short plan, then reads,
  writes and edits files (edits are shown as diffs) and runs commands, builds and tests. It can start a dev
  server and open its page. After changing code it runs the project's check (tests, a build or the script)
  and fixes what fails, up to three rounds, then says plainly whether it works. Writing a file or running a
  command asks first (Allow once / Allow for this chat / Don't allow); the Tools menu has a per-folder
  switch to stop asking (off by default). It never writes outside the folder without an OK that names the
  path, and commands that delete or overwrite outside the folder (`rm -rf /`, `format`, `curl | sh`, ...)
  are blocked outright. Uses the New Horizon Coder model when it is downloaded, else the strongest
  downloaded model with tools.
  Shortcuts so a small local model needs fewer, shorter steps: fast code search (text or regex, file
  filter, context lines, grouped per file), a cached index of definitions (`find_symbol`, `read_symbol`, and
  an outline instead of the whole text for long files), targeted edits (replace one function or class,
  insert after a line or a definition, rename across the project with a preview), one-call starter projects
  (web page, canvas game, React page, Python script, Node tool, Python web app), short built-in notes on
  HTML/CSS, the DOM, canvas, React, Python and Node, a quick syntax check after every change, and Undo on
  every change card. After a change it runs whatever checks the project has installed (prettier, eslint,
  tsc, npm test, ruff, black, mypy, pytest, cargo, go vet); it never installs anything and says which ones it
  skipped. Old tool output is shortened and reads of files that changed since are dropped.
  Against getting stuck on made-up code: after each change to a web page or script it checks the code for
  browser features that don't exist (like `ctx.createBlendNode`) and tells the model the real names and the
  right way (it never blocks the change); for a web page it also opens the page in a hidden locked preview
  for a few seconds and passes the first error (message, file:line and that line of code) back to the model.
  The same change sent again isn't run again, the same mistake a second time gets a firmer note with the
  fix, and the third time the turn stops with a calm line in the chat saying what it tried.
- **Ask a folder** (Tools menu, or a project's Reference folder): New Horizon reads a folder of notes, PDFs,
  Word files and code on this computer, keeps a word index (BM25) in the app's data folder and answers from
  the best passages, naming the files (click to open). Only changed files are read again.
- **One-click plugins:** see Plugins above. The settings file (mcp.json) is still under Advanced.

**Model and effort picker** (under the message box, like Claude): switch models in one click and
choose how hard the AI tries, with Claude's effort levels: Low, Medium, High, Extra high or Max
(from High up, New Horizon Pro and Ultra think before answering; Ultra thinks at three depths).
Under each model's name, in lighter gray, is the real model and its size in parameters ("Ternary Bonsai 2 (Qwen3.5) · 9B").
Each model shows the memory it would need uncompressed (every weight at 16 bits), struck through,
next to what it needs compressed, or the real figure once measured on this computer.

**Projects** (sidebar): group chats about one thing. Each project has its own instructions and a few
small reference files (text or code, 6,000 characters in all), and every chat in it follows them.

**Settings → Personal preferences:** a few lines about you and how you like answers, used in every chat.
**Settings → Memory** (off until you turn it on): a short list of facts about you, used in every chat. Add, edit
or delete them in Settings. With memory on, say "remember that ..." in a chat and New Horizon offers a
"Save to memory" chip with the fact; nothing is saved unless you press it. Kept on this computer only.

**Study** (Tools menu, any model): "Study: quiz me" or "Make flashcards", then paste notes, type a topic or attach
files and send. New Horizon makes a multiple-choice quiz (right answers and short explanations) or flashcards
(5 by default, up to 15) shown as cards in the chat: pick answers or flip cards, go back and forth, score at the end.

**Writing canvas:** long answers, essays and code get "Open in canvas": an editable page beside the chat
(monospace for code) with Copy, Download, Undo and "Ask New Horizon to change it". On narrow windows it covers
the chat, with a back button.

**Live preview:** when an answer has a web page (HTML with CSS and JavaScript), a picture (SVG), React, a Mermaid
diagram or Python, the side panel opens by itself with Preview and Code tabs (turn this off in Settings, under
"Preview and running code"). Edit the code and the preview updates. Download saves the right file type (React and
diagrams can also be saved as a web page), Open in browser shows it full size, and a menu picks between several
previews in one chat. Previews run in a locked frame with no access to your files, the app or the internet.
React, Babel and Mermaid are built in (about 6.9 MB, 1.7 MB compressed). Python runs on this computer too, with
numpy and matplotlib charts, after a one-time "Download Python" (Pyodide, about 28 MB, checked file by file).
Ask "make me a horse" and New Horizon answers with a drawing you can see. New Horizon Pro and Ultra also get a
"Run code" tool (Tools menu) to work out exact math and data answers in the same locked box.

**Web search** (optional, off by default; Settings → "Let New Horizon search the web"): the Tools menu gets
"Search the web" for the next question. The app asks DuckDuckGo, reads the top 5 results and the first 2 or 3
pages (https only), and the answer lists its numbered sources as links. New Horizon Pro and Ultra can also search by
themselves when it's on (untick Web search in the Tools menu to stop that).
**Styles** (in the model menu): Normal, Concise, Explanatory, Formal or Learning (a step-by-step tutor).

**Edit and versions:** edit any message you sent and New Horizon answers again. Try again and edits keep
the earlier versions; flip between them with ‹ 1 / 2 ›.

**Side panel:** code blocks get Open, which shows the code in the same side panel as the canvas and the live
preview, to copy, change or save as a file.

**Attachments:** up to 5 files per message (8,000 characters in all), by the + button or by
dropping them on the chat: text and code, plus PDF, Word (.docx), OpenDocument (.odt) and RTF, which
the app turns into text (the chip says "Read 12 pages"; scanned PDFs, which are only pictures, are
explained instead). PDF and Word need the app; in a normal browser they get a note. A long paste
becomes an attachment by itself.

**Talk and listen:** the microphone in the message box turns speech into text offline with
whisper.cpp. The speech model (whisper base.en, 148 MB) downloads the first time, with a progress
line, and is checked against a pinned SHA-256. Every answer has **Read aloud**, using the computer's
own voices (hidden if it has none). **Settings → Voice** downloads or deletes the speech model and
picks the read-aloud voice.

**Pictures** (New Horizon Pro and Ultra): attach up to 4 pictures (a screenshot, a photo of homework) with the
+ button, by dropping them or by pasting a screenshot, and ask about them. The app makes each one smaller
(at most 1280 pixels and about a megapixel, JPEG) before sending it. The first time, the model's picture
reader (its vision projector, `*-mmproj-Q8_0.gguf`, about 0.6 GB, pinned and SHA-256 checked) is
downloaded; the engine then starts with `--mmproj` (src-tauri/src/vision.rs, src/vision.js). If the model
in use can't see pictures, the box says which one can and offers to switch (or download it). Only small
thumbnails are saved with the chat; the full pictures are kept until the app closes.

**Making pictures** (New Horizon Imagine, any chat model): download it from the model menu or the Models panel
(it sits under the chat models and never replaces the one in use). Then ask "draw a lighthouse at dusk" or
"make a picture of a red fox in the snow", or pick **Make an image** in the Tools menu and describe it. The
answer shows "Making your picture… step 3 of 8" and then the picture, with **Save** and **Make another**
(and **Open in panel** when the preview panel is there). If it isn't downloaded, the answer offers the
download with its size. New Horizon Pro and Ultra can also call a `make_image` tool (Tools menu switch
"Make pictures", off by default). Pictures are 1024 px on Apple Silicon (Metal) and 512 px elsewhere;
on a PC CPU one takes several minutes. They are kept in the app's data folder (`pictures/`, the newest 300).
Engine: stable-diffusion.cpp's `sd-cli` sidecar (src-tauri/src/imagegen.rs, src/imagine.js).

**Recommended for this computer:** the app reads the total memory and free disk space and suggests the
strongest model that runs comfortably (needs no more memory than the computer has, uses at most 60% of
it, and fits on the drive with 2 GB to spare; models.rs `recommended`). On first start a small card on
the start screen offers it ("Use this model" downloads it if needed and switches; nothing downloads
before that press), and the model menu and Models panel show a "Recommended for this computer" badge.

**Chat menu (⋯):** export the chat as Markdown, copy the whole chat, move it to a project, delete it.
Answers use only as much of the chat as the model can see, dropping the oldest messages first.

**Keyboard shortcuts** (Ctrl or ⌘ + / shows them): N new chat, K search, B hide the chat list,
Shift C copy the last answer, Shift E export, ↑ in an empty box edits your last message, Esc stops an answer.

**Use in browser** (sidebar → More): opens New Horizon in Chrome, Safari, Edge or Firefox on the same computer,
using the model active in the app. A local server on `127.0.0.1:8789` serves the same page with a
private key in the link (`#key=…`, never sent in requests' addresses). Only this computer can open it,
and only with the key; other host names are refused. Chat, projects, styles and effort work there;
Workspace, plugins and model downloads stay in the app. Browser chats are kept by that browser.
It can turn on with the app, and **Make a new private link** stops old links working.

**API keys** (sidebar → More): an OpenAI-compatible API for your own programs at
`http://127.0.0.1:8788/v1`, protected by a key. **Copy setup** turns it on and copies the base URL, key and
model name for another app. Optionally reachable through Share online.

**Use in browser** (sidebar → More, or Tools menu): one **Set up** button saves a Chrome/Edge/Brave side panel
extension to Downloads, copies its folder location, and opens the connect page and your browser's extensions
page; turn on Developer mode, press Load unpacked, paste the location and it connects by itself. The side panel can
summarize or answer questions about the page you're on (long pages are read in parts), and can click,
type, scroll and open addresses for you, with an Allow / Don't allow card before each step (never in
password or card fields). **Use open tabs** reads several tabs at once to compare or sum them up, and while
acting it can switch, open, close or group tabs, each after you allow it. While it's connected, Workspace and
Coder open web pages in your own browser too. It reconnects by itself and updates itself when the app updates. After updating to 0.8.0, connect it once more (the connect page gives it a second key for tabs).
The private-link chat page is under **More** in the same panel.
Details: docs/BROWSER.md.

**Updates:** from 0.4.0 the app downloads new versions by itself and installs them when it closes
(or press Restart now). The update is saved to disk (resumable), not kept in memory. **Settings → Updates**
shows the last check and has Check now. Setup for the owner: docs/UPDATES.md.

**Nothing lost when it closes:** closing the window, Cmd+Q, Quit in the Dock, Alt+F4 or an update restart
first saves the last change. Settings, memory facts, a message you haven't sent and an open canvas come back
after a restart or a crash; the app's own settings files keep a backup copy like the chats. On a Mac, logging
out or shutting down waits a moment for the save and then goes on. If a settings file you edited by hand can't
be read, the last good copy is used and your file is kept beside it (Plugins says so).

**Share online** (sidebar → More): one button puts the AI on the internet through Cloudflare, with no
terminal. The app runs a small chat page with limits (questions per visitor per hour, answer
length, a waiting line), downloads Cloudflare's connector the first time, and shows the public
address. Two kinds of address: a free random *quick address*, or the owner's own domain using a
tunnel token from the Cloudflare dashboard. Visitors use whichever model is active.

**Built with:** Tauri 2 (app shell), two local engines run as hidden sidecars on `127.0.0.1`:
`bitnet-server` (microsoft/BitNet, pinned) and `gguf-server` (llama.cpp v1.1.1, Metal GPU on Mac).

## Windows accounts with non-English letters

Windows user folders like C:\Users\José, C:\Users\Иван or C:\Users\张伟 work with every model. The BitNet
engine can't read such letters in a file path, so on Windows New Horizon starts each engine in the model's
folder and passes plain relative file names (short 8.3 names as a fallback). Details in CLAUDE.md
("Windows user folders with non-English letters") and src-tauri/src/winpath.rs.

## Get installers (no building on your computer)

1. Create a GitHub repository and upload this folder.
2. **Actions → Build installers → Run workflow**, or change `version` in package.json (also in
   `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`) and push to main.
3. After roughly 30–60 minutes, **Releases** has a new release (and the permanent `downloads`
   release that the website links to) with:
   `LegendAI-Windows-Setup.exe`, `LegendAI-Mac-AppleSilicon.dmg`, `LegendAI-Linux.AppImage`.
4. The website asks GitHub for the newest release that has each file (the permanent `downloads` release
   by name first), so its buttons never point at a file that is still uploading. It shows the version,
   highlights the visitor's system, and warns phones, Intel Macs and Arm PCs. Its model cards and
   requirements table are checked against models.rs by `cargo test --lib browser`.
   The visitor's system goes first ("For this computer", the rest under "Other systems") and its
   first-time warning steps open by themselves; the memory list in the download box follows the
   requirements table (checked by the website jsdom test). Cloudflare publishes `website/` on every push to main.

## Build on your own computer

Needs Python 3.9+, Node 20+, Rust, CMake, git and clang
(Windows: Visual Studio 2022 with **C++ Clang tools**; Mac: Xcode command line tools).

```bash
npm install
python scripts/build_engine.py   # builds both engines (10–30 min)
python scripts/build_engine.py --engine image   # the picture engine, sd-cli (5–15 min)
python scripts/fetch_model.py    # optional: the 1.2 GB starter model, to run the engine by hand
npm run dev                      # run the app
npm run build                    # installer in src-tauri/target/release/bundle/
```

## Online sharing

Built into the app (**Share online**). `web-demo/` holds the visitor page it serves, plus a
stand-alone Python version for running without the app (see `web-demo/README.md`).

## Before you sell it

- **Code signing.** Unsigned installers show "unknown publisher" on Windows, and Mac users must
  right-click → Open the first time. Get a Windows code-signing certificate and an Apple Developer
  account ($99/year), then add the secrets listed in `.github/workflows/release.yml`.
- **Processors.** x86-64 and Apple Silicon. PCs get three builds of the llama.cpp engine (AVX2, AVX, plain
  x86-64); `cpu.rs` picks the best one the processor supports and steps down if one stops with an illegal
  instruction. The BitNet engine (New Horizon, Plus) and Imagine need AVX2; without it the starter is Mini.
- **Low memory.** No graphics card is used on a PC. Under 6 GB of memory the app starts with and suggests
  Mini; under 8 GB the llama.cpp models use an 8K context.
- **Memory when idle (0.6).** The model isn't loaded when the app opens. It loads when you start typing (or a
  request arrives) and unloads after 5 minutes with no question (Settings → Speed and memory: 15, 30, 60
  minutes or never). The picture reader and Faster answers load only when used. **Free memory now** unloads it.
  Intel Macs are not built.
- **Licenses.** `resources/THIRD-PARTY-NOTICES.txt` ships in the app. Credit Microsoft BitNet and
  PrismML Ternary Bonsai (Qwen) on your website (already in the footer). Falcon (New Horizon Plus) requires the line
  "New Horizon Plus is built using artificial intelligence technology from the Technology Innovation
  Institute" in public statements, and your terms of use must pass on TII's Acceptable Use Policy.
- **Privacy wording.** The app sends nothing anywhere except: downloading models (and the optional
  picture readers, Imagine, Faster answers and speech model) from Hugging Face when the user asks,
  a version check with GitHub at startup, Python from jsDelivr on request, Node.js (nodejs.org) and
  uv and Python (GitHub) the first time a plugin needs them, Hugging Face searches and MCP Registry searches
  the user types, and whatever plugins,
  Chrome, sharing, API access or web search (questions to DuckDuckGo) the user turns on. The
  website's privacy page (website/privacy.html) says the same.
- **Payments** are not built in. Sell through a merchant of record (Paddle, Lemon Squeezy,
  Gumroad) and email each buyer a licence key (below).
- **Licence keys and the 14-day free trial** are built in but **switched off**: today everyone
  gets the full app ("Licence: Free version" in Settings). Keys are checked offline (Ed25519
  signatures, no network call). With the switch on, a 14-day trial starts the first time the app
  opens; after it, new chats (also the API, Use in browser and Share online) stop with a
  "Your free trial has ended" screen that takes a key. To switch it on:
  1. On your own computer, once: `pip install cryptography` then
     `python scripts/licence_keys.py make-keys`. The private key is saved to
     `~/.newhorizon-licence/private.key` (the script refuses to save it inside the repository).
     Back it up and never share it: losing it means old keys stop working if you make a new pair.
  2. Paste the printed line `pub const PUBLIC_KEY_HEX: &str = "...";` over the placeholder in
     `src-tauri/src/licence.rs`.
  3. Set `BUY_URL` in the same file to your shop page (https). Left empty, the Buy button stays hidden.
  4. Flip `pub const ENFORCE: bool = false;` to `true` in the same file. (The app refuses to build
     with `true` while the public key is still the placeholder.)
  5. Release as usual (change the version in package.json and push to main).
  For each buyer: `python scripts/licence_keys.py issue --name "Jane Smith" --email jane@example.com`
  (optional `--plan`, `--date YYYY-MM-DD`) and email them the key. `check KEY` shows what a key holds.
  The trial date sits in the app data folder (`licence.json`, plus a copy) with a light tamper check:
  it stops casual edits and clock changes, not a determined person.

## Project layout

```
src/                         UI (index.html, styles.css, main.js)
src-tauri/src/lib.rs         engines, model switching, commands for the UI
src-tauri/src/enginekey.rs, src/enginelink.js  the engine's private key (new each start); the window's engine requests go through the app (answers stream on in batches of at most 8 ms)
src-tauri/src/models.rs      model catalog, resumable download with SHA-256 check
src-tauri/src/verify.rs      download checks: size + SHA-256 before use, one retry, checks remembered in verified.json
src-tauri/src/winpath.rs     Windows: engines start in the model folder with plain relative paths (user folders like C:\Users\José)
src-tauri/src/fsretry.rs     Windows: renames that wait a moment for a file a virus scanner holds (saves, finished downloads)
src-tauri/src/tools.rs       workspace tools, confined to the chosen folder
src-tauri/src/mcp.rs         client for local MCP servers (plugins)
src-tauri/src/runtimes.rs    the app's own Node.js and uv for plugins (pinned, SHA-256 checked, fetched on first use)
src-tauri/src/builtin.rs     the built-in plugins (calculator, weather, notes, Plugin Maker...), run inside the app
src-tauri/src/catalog.rs     the plugin catalog and the MCP Registry search
src-tauri/src/hfimport.rs    adding any GGUF model from Hugging Face (search, sizes that fit, pinned and checked)
src-tauri/src/lora.rs        model adapters (Qwen 4 Uncensored's), dropped for the session if the engine refuses one
src-tauri/src/coder.rs       New Horizon Coder's checks: paths and symlinks, blocked commands, edits, diffs, project overview
src-tauri/src/folders.rs     Ask a folder: walking, chunks with line numbers, BM25 index, incremental updates
src-tauri/src/codeindex.rs   Coder's fast search, definitions index and outlines, symbol edits, renames
src-tauri/src/starters.rs    Coder's starter projects (files in src-tauri/starters/)
src-tauri/src/codedocs.rs    Coder's built-in notes (src-tauri/coder-docs/*.md)
src-tauri/src/agent.rs       commands for coder.rs and folders.rs, the dev server, one-click plugins
src/plugins.js, plugins.css, hfmodels.js   the Plugins page and the Hugging Face model search
src/coder.js, folders.js, coder.css   New Horizon Coder, Ask a folder, tools ready out of the box
src/webapi.js, coderfix.js   Coder: made-up browser features check (list of real names), loop guard, page run-and-fix
src-tauri/src/share.rs       Share online: visitor chat server with limits + cloudflared control
src-tauri/src/api.rs         API keys: OpenAI-compatible local API (+ the extension's connect page on /)
src-tauri/src/docs.rs        reads attached PDF, Word, OpenDocument and RTF files as text
src-tauri/src/voice.rs       speech to text (whisper.cpp via whisper-rs), speech model download
src/files.js, src/voice.js   attachments of PDF/Word files; microphone, Read aloud, Voice settings
src-tauri/src/browser.rs     Use in browser: the app's own page on 127.0.0.1, behind a private key
src-tauri/src/websearch.rs   optional web search: DuckDuckGo's HTML results, page text, the on/off switch
src/chat.js, chat.css        how answers look (Markdown, code colours, links, math as text) and stream in
src/polish.js, polish.css    tidy window: sidebar More, theme button, Settings groups, small layout fixes
src/tidy.js, tidy.css        Chat options → Rename, the Models panel in groups like Settings
src/perf.js                  speed with long answers and big chats: only the part still being written is redrawn
src/chatcache.js             going back to one of the last 2 chats you left reuses its messages instead of drawing them again
src-tauri/src/sampling.rs, src/sampling.js  each model's published settings (engine, API, shared links, page) and context
                             (main.js render()/renderList() keep the rows of messages and chats that didn't change)
src/assist.js (+ study.js, memory.js, canvas.js, search.js, assist.css)  Study, Memory, Canvas, Web search
src/preview.js (+ preview.css, preview-frame.html, vendor/), src-tauri/src/preview.rs  Live preview, Python, run_code
src-tauri/src/extension.rs   Browser side panel extension: connect page, one-time pairing codes, extension files
src-tauri/src/licence.rs     Licence keys (offline Ed25519 check) and the 14-day trial; ENFORCE switch (off)
scripts/licence_keys.py      owner's tool: make the key pair once, then a key for each buyer
browser/                     the extension's connect page (page.html) and the extension (extension/, chat.js shared)
src-tauri/src/imagegen.rs    New Horizon Imagine: pinned picture model files, download, sd-cli runs, Save
src/imagine.js, imagine.css  picture requests in chat, progress, Save / Make another, model card, Tools entry
src/a11y.js                  keyboard and screen reader help: menus, panels, the + button, answer announcer
src/a11y.css                 contrast fixes for both themes (loaded last); docs/accessibility.md has the check
src-tauri/src/providers.rs   cloud providers: keys, adapters (OpenAI, Anthropic, Gemini, compatible), privacy checks, usage log
src/cloudlink.js, router.js  cloud requests through the app; which model answers (routing modes, reasons, costs)
src/shell.js, shell.css      the sections, full pages, where-answers-run badge, greeting, AI tools row
src/modelspage.js            Models: on this computer, cloud providers, routing, usage
src/projectspage.js          project pages, project memory, chat summaries (working memory)
src/knowledge.js             Knowledge: search everything, memory, folders, chat import
src/workflows.js, compare.js Workflows (steps, runs, schedules, templates); two models side by side
tests/smoke/page.cjs         the whole page in a simulated window with a fake app (CI)
src-tauri/src/crashlog.rs    a short note in crash-log.txt (app data) if the app itself crashes
src-tauri/src/store.rs, src/store.js  chats and projects saved as files in app data (atomic, with a .bak)
src-tauri/src/quit.rs        every way of quitting (close, Cmd+Q, Dock, exit) lets the page save first
src/keep.js                  the unsent message and an open canvas come back after a restart
scripts/build_engine.py      builds bitnet-server and gguf-server (and sd-cli with --engine image)
scripts/fetch_model.py       downloads the starter BitNet model (for running the engine by hand)
web-demo/                    online demo page + Cloudflare Tunnel guide
.github/workflows/release.yml  Windows, Mac and Linux installers
```

## Tests that can be run

```bash
cd src-tauri
LEGEND_MCP_TEST=/some/folder/with/notes.txt cargo test --lib mcp -- --nocapture   # plugins
cargo test --lib store; cargo test --lib mcp; cargo test --lib extension   # saved chats, plugins starting, extension status
cargo test --lib quit                                                       # nothing lost when the app closes
cargo test --lib fsretry                                                    # renames that wait for a held file (Windows)
cargo test --lib sampling; cargo test --lib api_fills                       # each model's settings and context
cargo test --lib code; cargo test --lib folders                                                         # Coder: paths, commands, search, symbols, docs
cargo test --lib crashlog; cargo test --lib api; cargo test --lib share; cargo test --lib browser  # security fixes (docs/security-review.md)
cargo test --lib enginekey; cargo test --lib forwarded_requests                 # the engine's private key
cargo test --lib a_slow_plugin                                              # one slow plugin doesn't hold up the others
LEGEND_DOWNLOAD_TEST=1 cargo test --lib download_pro -- --nocapture             # 6.7 GB download
LEGEND_SHARE_TEST_ENGINE=<engine port> cargo test --lib -- --nocapture          # sharing server + API keys
```

The whole app, clicked through like a person: see `tests/e2e/README.md`.
The browser page and the extension's side panel in a real browser (WebKitGTK): `tests/browser/run.sh`.
