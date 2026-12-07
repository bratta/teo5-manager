/** Modal dialogs built on <dialog>. Each resolves with the user's choice. */
import { h } from "./dom";

function modal<T>(build: (close: (v: T) => void) => HTMLElement, cancelValue: T, wide = false): Promise<T> {
  return new Promise((resolve) => {
    const dlg = h("dialog", { class: `modal${wide ? " modal-wide" : ""}` });
    let done = false;
    const close = (v: T) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      close(cancelValue);
    });
    dlg.append(build(close));
    document.body.append(dlg);
    dlg.showModal();
  });
}

export function confirmDialog(opts: { title: string; body: (Node | string)[]; confirm: string; danger?: boolean }): Promise<boolean> {
  return modal<boolean>(
    (close) =>
      h("form", { method: "dialog", class: "modal-body", onsubmit: (e: Event) => (e.preventDefault(), close(true)) },
        h("h2", {}, opts.title),
        ...opts.body.map((b) => (typeof b === "string" ? h("p", {}, b) : b)),
        h("div", { class: "row modal-actions" },
          h("button", { type: "button", class: "btn", onclick: () => close(false) }, "Cancel"),
          h("button", { type: "submit", class: `btn ${opts.danger ? "btn-danger" : "btn-primary"}`, autofocus: true }, opts.confirm),
        ),
      ),
    false,
  );
}

export function alertDialog(title: string, body: string): Promise<void> {
  return modal<void>(
    (close) =>
      h("div", { class: "modal-body" },
        h("h2", {}, title),
        h("p", {}, body),
        h("div", { class: "row modal-actions" }, h("button", { class: "btn btn-primary", onclick: () => close(), autofocus: true }, "OK")),
      ),
    undefined,
  );
}

export interface Choice<T> {
  value: T;
  label: string;
  detail?: string;
}

/** A searchable list; resolves with the chosen value or null. */
export function chooseDialog<T>(title: string, intro: string, choices: Choice<T>[], empty = "Nothing to choose from."): Promise<T | null> {
  return modal<T | null>(
    (close) => {
      const list = h("ul", { class: "choice-list" });
      const search = h("input", { class: "input", type: "search", placeholder: "Filter…", "aria-label": "Filter" });
      const render = () => {
        const q = search.value.trim().toLowerCase();
        list.replaceChildren(
          ...choices
            .filter((c) => !q || `${c.label} ${c.detail ?? ""}`.toLowerCase().includes(q))
            .map((c) =>
              h("li", {},
                h("button", { class: "choice", type: "button", onclick: () => close(c.value) },
                  h("span", { class: "choice-label" }, c.label),
                  c.detail ? h("span", { class: "choice-detail muted" }, c.detail) : null,
                ),
              ),
            ),
        );
        if (!list.childElementCount) list.append(h("li", { class: "muted choice-empty" }, empty));
      };
      search.addEventListener("input", render);
      render();
      return h("div", { class: "modal-body" },
        h("h2", {}, title),
        h("p", { class: "muted" }, intro),
        choices.length > 8 ? search : null,
        list,
        h("div", { class: "row modal-actions" }, h("button", { class: "btn", onclick: () => close(null) }, "Cancel")),
      );
    },
    null,
    true,
  );
}

export function textDialog(title: string, label: string, value: string, maxLength?: number): Promise<string | null> {
  return modal<string | null>(
    (close) => {
      const input = h("input", { class: "input wide", value, ...(maxLength ? { maxlength: maxLength } : {}), autofocus: true });
      return h("form", { class: "modal-body", onsubmit: (e: Event) => (e.preventDefault(), close(input.value)) },
        h("h2", {}, title),
        h("label", { class: "stack" }, h("span", { class: "muted" }, label), input),
        h("div", { class: "row modal-actions" },
          h("button", { type: "button", class: "btn", onclick: () => close(null) }, "Cancel"),
          h("button", { type: "submit", class: "btn btn-primary" }, "OK"),
        ),
      );
    },
    null,
  );
}
