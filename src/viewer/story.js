(() => {
  const root = document.documentElement;
  const deck = document.querySelector(".deck");
  const sections = [...deck.querySelectorAll(".card")];
  const modeSwitch = document.querySelector(".mode");
  const modes = [...modeSwitch.querySelectorAll("button")];
  const progress = document.querySelector(".progress");
  const marks = [...progress.querySelectorAll("button")];
  const footer = document.querySelector(".story-controls");
  const previous = footer.querySelector("[data-prev]");
  const next = footer.querySelector("[data-next]");
  const play = footer.querySelector("[data-play]");
  const counter = footer.querySelector(".counter");
  const announcer = document.querySelector("[data-announcer]");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let scrollStart = 0;
  let playing = false;
  let timer;
  let startTouch;

  const story = () => root.dataset.mode === "story";

  function hashIndex() {
    return sections.findIndex((section) => `#${section.id}` === location.hash);
  }

  function schedule() {
    clearTimeout(timer);
    play.textContent = playing ? "Pause" : "Play";
    play.setAttribute("aria-pressed", String(playing));
    if (!playing || !story()) return;
    timer = setTimeout(() => {
      if (index < sections.length - 1) show(index + 1);
      else {
        playing = false;
        schedule();
      }
    }, Number(sections[index].dataset.seconds) * 1_000);
  }

  function show(position, updateHash = true) {
    index = Math.max(0, Math.min(sections.length - 1, position));
    for (const [i, section] of sections.entries()) {
      section.hidden = story() && i !== index;
      marks[i].classList.toggle("past", i < index);
      if (i === index) marks[i].setAttribute("aria-current", "step");
      else marks[i].removeAttribute("aria-current");
    }
    previous.disabled = index === 0;
    next.disabled = index === sections.length - 1;
    counter.textContent = `${index + 1} / ${sections.length}`;
    if (story()) {
      deck.scrollTop = 0;
      if (updateHash) {
        try { history.replaceState(null, "", `#${sections[index].id}`); } catch { /* File URL history can be restricted. */ }
      }
      announcer.textContent = `Card ${index + 1} of ${sections.length}. ${sections[index].dataset.label}.`;
    }
    schedule();
  }

  function setMode(mode, initial = false) {
    const wasStory = story();
    if (mode === "story" && !wasStory && !initial && Math.abs(scrollY - scrollStart) > 1) {
      index = 0;
      if (scrollY > 1) {
        const edge = document.querySelector(".masthead").getBoundingClientRect().bottom;
        let best = 0;
        for (const [i, section] of sections.entries()) {
          const { top, bottom } = section.getBoundingClientRect();
          const visible = Math.min(bottom, innerHeight) - Math.max(top, edge);
          if (visible > best) {
            best = visible;
            index = i;
          }
        }
      }
    }
    root.dataset.mode = mode;
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.modeButton === mode));
    progress.hidden = footer.hidden = !story();
    playing = false;
    show(index, !initial);
    if (!story()) {
      sections[index].scrollIntoView({ block: "start" });
      scrollStart = scrollY;
    }
  }

  function togglePlay() {
    playing = !playing;
    if (playing && index === sections.length - 1) show(0);
    else schedule();
  }

  const begin = deck.querySelector(".begin");
  if (begin) {
    begin.hidden = false;
    begin.addEventListener("click", () => {
      if (!story()) setMode("story");
      show(1);
      playing = true;
      schedule();
      play.focus({ preventScroll: true });
    });
  }

  const city = deck.querySelector(".skyline");
  if (city) {
    const slider = city.querySelector("input");
    const blocks = city.querySelectorAll("[data-day]");
    const readout = city.querySelector(".sky-readout");
    const marker = city.querySelector(".locator");
    let current = blocks[slider.value];
    function selectDay(block) {
      current.classList.remove("selected");
      current = block;
      current.classList.add("selected");
      // A short column can be hidden behind a taller one in front.
      marker.setAttribute("transform", `translate(${block.dataset.top})`);
      marker.setAttribute("visibility", block.dataset.day === slider.defaultValue ? "hidden" : "visible");
      slider.value = block.dataset.day;
      readout.textContent = block.querySelector("title").textContent;
      slider.setAttribute("aria-valuetext", readout.textContent);
    }
    selectDay(current);
    slider.hidden = false;
    slider.addEventListener("input", () => selectDay(blocks[slider.value]));
    city.addEventListener("pointerover", (event) => {
      const block = event.target.closest("[data-day]");
      if (block && block !== current) selectDay(block);
    });
  }

  modeSwitch.hidden = false;
  previous.addEventListener("click", () => show(index - 1));
  next.addEventListener("click", () => show(index + 1));
  play.addEventListener("click", togglePlay);
  for (const [i, mark] of marks.entries()) mark.addEventListener("click", () => show(i));
  for (const button of modes) button.addEventListener("click", () => {
    const mode = button.dataset.modeButton;
    if (root.dataset.mode !== mode) setMode(mode);
  });
  document.addEventListener("keydown", (event) => {
    if (!story() || event.altKey || event.ctrlKey || event.metaKey || event.target.closest("select, input, textarea")) return;
    if (event.key === "ArrowRight") show(index + 1);
    else if (event.key === "ArrowLeft") show(index - 1);
    else if (event.key === "Home") show(0);
    else if (event.key === "End") show(sections.length - 1);
    else if ((event.key === "k" || event.key === " ") && !event.target.closest("button, a")) togglePlay();
    else return;
    event.preventDefault();
  });

  deck.addEventListener("touchstart", (event) => {
    if (!story() || event.touches.length !== 1 || event.target.closest("button, input, select, a")) return;
    startTouch = event.touches[0];
  }, { passive: true });
  deck.addEventListener("touchend", (event) => {
    if (!startTouch) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - startTouch.clientX;
    const dy = end.clientY - startTouch.clientY;
    startTouch = null;
    if (story() && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) show(index + (dx < 0 ? 1 : -1));
  }, { passive: true });
  deck.addEventListener("touchcancel", () => { startTouch = null; });

  function pause() {
    playing = false;
    schedule();
  }
  deck.addEventListener("focusin", pause);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  reducedMotion.addEventListener("change", pause);
  root.addEventListener("deck-scroll-shift", ({ detail }) => { scrollStart += detail; });
  window.addEventListener("hashchange", () => {
    const found = hashIndex();
    if (story() && found >= 0) show(found, false);
  });

  const clockSelect = document.querySelector(".clock-select select");
  if (clockSelect) clockSelect.addEventListener("change", () => {
    for (const plot of document.querySelectorAll("[data-clock]")) plot.hidden = plot.dataset.clock !== clockSelect.value;
  });

  index = Math.max(0, hashIndex());
  setMode(root.hasAttribute("data-embedded") ? "scroll" : "story", true);
})();
