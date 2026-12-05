(() => {
  const root = document.documentElement;
  const tabs = [...document.querySelectorAll("[data-design-option]")];
  const picker = document.querySelector(".comparison-select");
  const masthead = document.querySelector(".masthead");
  const topbar = masthead.querySelector(".topbar");
  const deck = document.querySelector(".deck");
  const cards = [...deck.querySelectorAll(".card")];
  const jumpButtons = [...document.querySelectorAll(".progress button")];
  const isStory = () => root.dataset.mode === "story";

  function showDesign(id) {
    if (root.dataset.design === id) return;
    const edge = masthead.getBoundingClientRect().bottom;
    const anchor = isStory() ? null : cards.find((card) => card.getBoundingClientRect().bottom > edge + 3);
    const offset = anchor ? Math.max(0, edge - anchor.getBoundingClientRect().top) : 0;
    const previousScroll = scrollY;
    const atEnd = anchor && Math.abs(previousScroll + innerHeight - root.scrollHeight) <= 1;
    root.dataset.design = id;
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.designOption === id));
    picker.value = id;
    const height = updateScrollMargin();
    if (anchor) {
      const box = anchor.getBoundingClientRect();
      scrollTo(0, atEnd ? root.scrollHeight : scrollY + box.top - height + Math.min(offset, box.height - 4));
      root.dispatchEvent(new CustomEvent("deck-scroll-shift", { detail: scrollY - previousScroll }));
    }
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => showDesign(tab.dataset.designOption));
  }
  picker.addEventListener("change", () => showDesign(picker.value));
  const preset = new URLSearchParams(location.search).get("design");
  if (tabs.some((tab) => tab.dataset.designOption === preset)) showDesign(preset);

  for (const button of document.querySelectorAll("[data-source-target]")) {
    button.addEventListener("click", () => {
      const index = cards.findIndex((card) => card.id === button.dataset.sourceTarget);
      if (index < 0) return;
      if (isStory()) {
        jumpButtons[index].click();
        jumpButtons[index].focus({ preventScroll: true });
      } else {
        cards[index].scrollIntoView({ block: "start" });
        cards[index].setAttribute("tabindex", "-1");
        cards[index].focus({ preventScroll: true });
      }
    });
  }

  function updateScrollMargin() {
    const height = topbar.getBoundingClientRect().bottom - masthead.getBoundingClientRect().top;
    root.style.setProperty("--masthead-height", height + "px");
    return height;
  }
  updateScrollMargin();
  new ResizeObserver(updateScrollMargin).observe(masthead);
})();
