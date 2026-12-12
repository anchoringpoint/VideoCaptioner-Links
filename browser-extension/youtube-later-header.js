function vclMountYouTubeLaterHeader(panel, onOpen) {
  const trigger = document.createElement("button");
  trigger.id = "vcl-youtube-later-trigger";
  trigger.type = "button";
  trigger.title = "稍后再看";
  trigger.setAttribute("aria-label", "稍后再看");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", panel.id);
  trigger.setAttribute("aria-haspopup", "dialog");
  const clock = document.createElement("span");
  clock.setAttribute("aria-hidden", "true");
  trigger.append(clock);
  panel.dataset.vclYoutubeLater = "hover";
  let closeTimer;

  function place() {
    const anchor = trigger.getBoundingClientRect();
    const width = Math.min(390, innerWidth - 16);
    const top = Math.round(anchor.bottom + 4);
    const left = Math.round(Math.max(8, Math.min(anchor.left + (anchor.width - width) / 2, innerWidth - width - 8)));
    panel.style.setProperty("--vcl-later-top", `${top}px`);
    panel.style.setProperty("--vcl-later-left", `${left}px`);
  }

  function close() {
    clearTimeout(closeTimer);
    if (panel.matches(":popover-open")) panel.hidePopover();
    trigger.setAttribute("aria-expanded", "false");
  }

  function hovered() {
    return trigger.matches(":hover") || panel.matches(":hover");
  }

  function open() {
    clearTimeout(closeTimer);
    if (!chrome.runtime?.id || !trigger.isConnected || panel.matches(":popover-open")) return;
    place();
    panel.showPopover();
    trigger.setAttribute("aria-expanded", "true");
    onOpen();
  }

  function leave(event) {
    if (trigger.contains(event.relatedTarget) || panel.contains(event.relatedTarget)) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { if (!hovered()) close(); }, 150);
  }

  for (const node of [trigger, panel]) {
    node.addEventListener("mouseenter", open);
    node.addEventListener("mouseleave", leave);
  }
  trigger.addEventListener("focus", () => { if (trigger.matches(":focus-visible")) open(); });
  trigger.addEventListener("click", event => {
    if (!event.isTrusted) return;
    if (event.detail === 0) open();
    else if (!matchMedia("(hover: hover)").matches) {
      if (panel.matches(":popover-open")) close();
      else open();
    }
  });
  trigger.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    open();
    panel.querySelector('input[type="search"]')?.focus();
  });
  document.addEventListener("focusin", event => {
    if (!hovered() && (trigger.contains(event.relatedTarget) || panel.contains(event.relatedTarget))
      && !trigger.contains(event.target) && !panel.contains(event.target)) close();
  });
  document.addEventListener("pointerdown", event => {
    if (!trigger.contains(event.target) && !panel.contains(event.target)) close();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !panel.matches(":popover-open")) return;
    event.stopPropagation();
    if (panel.contains(document.activeElement)) trigger.focus({preventScroll: true});
    close();
  });
  window.addEventListener("resize", () => { if (panel.matches(":popover-open")) place(); });

  function mount() {
    const end = document.querySelector("ytd-masthead #end");
    const buttons = end?.querySelector("#buttons");
    const host = buttons ?? end;
    if (!host || trigger.parentElement === host && panel.parentElement === host) return;
    close();
    const before = [...host.children].find(node => node.matches("ytd-notification-topbar-button-renderer, ytd-topbar-menu-button-renderer, #avatar-btn")
      || node.querySelector("ytd-notification-topbar-button-renderer, #avatar-btn"));
    host.insertBefore(trigger, before ?? null);
    trigger.after(panel);
  }

  document.addEventListener("yt-navigate-start", close);
  document.addEventListener("yt-navigate-finish", mount);
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); });
  window.addEventListener("blur", close);
  const observer = new MutationObserver(() => {
    if (!chrome.runtime?.id) observer.disconnect();
    else if (!trigger.isConnected || !panel.isConnected || trigger.parentElement?.id !== "buttons") mount();
  });
  observer.observe(document.body, {childList: true, subtree: true});
  mount();
}
