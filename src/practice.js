// 0.8: Practice. Under the start screen's ideas, a few practice partners: a job interview, a conversation in
// another language, a debate, and "teach it back". Picking one starts a new chat whose notes (chatnotes.js) hold
// the role, so every answer in it keeps playing that part, and puts a first message in the box to finish and send.
(() => {
  "use strict";
  const ideas = document.getElementById("ideas");
  if (!ideas || !window.NHChatNotes) return;
  const ROLES = [
    {
      label: "Job interview", sub: "Questions, then feedback on each answer",
      notes: "Play a friendly but realistic job interviewer. Ask one question at a time and wait for the answer. After each answer, give two lines of feedback (what was good, what to improve) and a short example of a stronger answer, then ask the next question. After 5 questions, give a score out of 10 and the 3 most useful tips.",
      first: "Let's practice a job interview for [the job I'm applying for]. Start with your first question.",
    },
    {
      label: "Speak a language", sub: "A simple conversation, with gentle corrections",
      notes: "Be a patient conversation partner in the language the person wants to practice. Write short, simple sentences in that language. After each of their messages, first correct their mistakes in one or two lines (in English), then answer and ask a question to keep the conversation going. Match their level.",
      first: "Let's practice [Spanish]. I'm a beginner. Start a simple conversation about my day.",
    },
    {
      label: "Debate", sub: "Argues the other side, then scores you",
      notes: "Be a fair, sharp debate opponent. Take the side opposite to the person's on the topic they give. Make one strong argument at a time, then respond to theirs directly. Keep each turn under 120 words. When they say \"score\", judge the debate fairly: the strongest points on each side and how they could argue better.",
      first: "Let's debate: [school uniforms should be required]. I'm for it. Go first.",
    },
    {
      label: "Homework hints", sub: "Hints and questions, not the answer",
      notes: "Be a patient tutor for homework. Never give the final answer or solve the whole problem. Ask what the person has tried, then give one small hint or one guiding question at a time. When they show a step, say whether it is right; if it is wrong, point to where and why, without fixing it for them. Use $…$ for math. Only when they say \"show me\", walk through the full solution step by step.",
      first: "Help me with this problem without giving me the answer: [paste the problem]",
    },
    {
      label: "Teach it back", sub: "You explain; it asks like a curious student",
      notes: "Play a curious student who knows nothing about the topic. The person will teach it to you. Ask one honest follow-up question at a time about what was unclear or missing. When they say \"how did I do\", list what they explained well, what was wrong or missing, and one thing to review.",
      first: "I'm going to teach you about [photosynthesis]. Ask me questions like a student would.",
    },
  ];

  const box = document.createElement("div");
  box.className = "practice";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Practice");
  const head = document.createElement("span");
  head.className = "practice-head";
  head.textContent = "Practice:";
  box.appendChild(head);
  for (const r of ROLES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-action";
    b.textContent = r.label;
    b.title = r.sub;
    b.onclick = () => start(r);
    box.appendChild(b);
  }
  ideas.after(box);
  // Shown with the ideas (they hide in Workspace mode).
  const follow = () => { box.hidden = ideas.hidden; };
  follow();
  new MutationObserver(follow).observe(ideas, { attributes: true, attributeFilter: ["hidden"] });

  function start(r) {
    if (typeof current !== "object" || !current) return;
    if (typeof busy !== "undefined" && busy) { if (typeof setToast === "function") setToast("Wait for the answer to finish, then start practicing."); return; }
    const box = document.getElementById("prompt");
    if (!current.items?.length && (current.notes || box?.value.trim()) && !confirm("Replace this chat's notes and the text in the message box with the practice role?")) return;
    const was = current;
    if (current.items?.length && typeof newChat === "function") newChat();
    if (was.items?.length && current === was) return; // the new chat didn't open: leave this one as it is
    NHChatNotes.set(r.notes);
    if (current.title === "New chat" || /^Practice: /.test(current.title || "")) current.title = `Practice: ${r.label}`;
    const p = document.getElementById("prompt");
    if (!p) return;
    p.value = r.first;
    p.dispatchEvent(new Event("input", { bubbles: true }));
    p.focus();
    const b = r.first.indexOf("[");
    if (b >= 0) p.setSelectionRange(b, r.first.indexOf("]", b) + 1);
    if (typeof setToast === "function") setToast("Change the part in brackets, then send. The chat's notes keep the role.", 6000);
  }

  window.NHPractice = { ROLES, start };
})();
