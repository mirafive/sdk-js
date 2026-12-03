/**
 * Just enough DOM for the handoff: elements with attributes, the few selectors the SDK uses
 * (`tag[attr]`, `[attr]`, `[attr*="part"]`, joined with commas), and a MutationObserver whose
 * records a test delivers by hand. The window is cast once, here.
 */
import type { Host } from "../consent/types";

const SIMPLE = /^([a-z]*)\[([a-z-]+)(?:\*=(["']?)(.*)\3)?\]$/i;

/** Whether an element of this tag and attributes matches a comma separated list of simple selectors. */
export function selects(
  selector: string,
  tag: string,
  attributes: Readonly<Record<string, string>>,
): boolean {
  return selector.split(",").some((part) => {
    const match = SIMPLE.exec(part.trim());
    if (!match) throw new Error(`the fake DOM does not know the selector ${part}`);
    const [, wanted, name, , value] = match;
    if (wanted && wanted.toUpperCase() !== tag) return false;
    const have = name === undefined ? undefined : attributes[name];
    if (have === undefined) return false;
    return value === undefined || have.includes(value);
  });
}

export interface FakeRecord {
  type: "attributes" | "childList";
  target: FakeElement;
  addedNodes: FakeElement[];
}

export class FakeElement {
  readonly nodeType = 1;
  readonly children: FakeElement[] = [];
  parent: FakeElement | undefined;
  readonly attributes: Record<string, string>;
  readonly tagName: string;
  readonly page: FakePage;

  constructor(tagName: string, attributes: Record<string, string>, page: FakePage) {
    this.tagName = tagName;
    this.attributes = { ...attributes };
    this.page = page;
  }

  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  hasAttribute(name: string) {
    return name in this.attributes;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
    this.page.records.push({ type: "attributes", target: this, addedNodes: [] });
  }
  removeAttribute(name: string) {
    delete this.attributes[name];
    this.page.records.push({ type: "attributes", target: this, addedNodes: [] });
  }
  matches(selector: string) {
    return selects(selector, this.tagName, this.attributes);
  }
  *descendants(): Generator<FakeElement> {
    for (const child of this.children) {
      yield child;
      yield* child.descendants();
    }
  }
  querySelectorAll(selector: string) {
    return [...this.descendants()].filter((element) => element.matches(selector));
  }
  cloneNode() {
    return new FakeElement(this.tagName, this.attributes, this.page);
  }
  replaceWith(next: FakeElement) {
    const parent = this.parent;
    if (!parent) return;
    parent.children.splice(parent.children.indexOf(this), 1, next);
    next.parent = parent;
    this.parent = undefined;
    this.page.records.push({ type: "childList", target: parent, addedNodes: [next] });
  }
  append(child: FakeElement) {
    this.children.push(child);
    child.parent = this;
    this.page.records.push({ type: "childList", target: this, addedNodes: [child] });
    return child;
  }
}

export class FakePage {
  readonly records: FakeRecord[] = [];
  readonly root = new FakeElement("HTML", {}, this);
  readonly nodeType = 9;
  readonly baseURI = "https://site.example/page";
  activeElement: FakeElement | null = null;
  callback: ((records: FakeRecord[]) => void) | undefined;
  disconnected = false;
  private readonly events = new EventTarget();

  readonly host: Host;

  constructor() {
    const watch = (callback: (records: FakeRecord[]) => void) => {
      this.callback = callback;
    };
    const stop = () => {
      this.disconnected = true;
    };
    class Observer {
      constructor(callback: (records: FakeRecord[]) => void) {
        watch(callback);
      }
      observe() {}
      disconnect() {
        stop();
      }
    }
    this.host = Object.assign(this.events, {
      document: this,
      MutationObserver: Observer,
    }) as unknown as Host;
  }

  querySelector(selector: string) {
    return this.root.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string) {
    return this.root.querySelectorAll(selector);
  }

  /** Adds an element the page's own script or markup made. */
  add(tag: string, attributes: Record<string, string> = {}, parent: FakeElement = this.root) {
    return parent.append(new FakeElement(tag.toUpperCase(), attributes, this));
  }

  /** What the browser's observer would deliver by now, until the page settles. */
  flush() {
    for (let round = 0; round < 10 && this.records.length > 0; round += 1) {
      this.callback?.(this.records.splice(0));
    }
    expectSettled(this.records);
  }

  /** The visitor moves focus into a frame: the window blurs. */
  focus(element: FakeElement) {
    this.activeElement = element;
    this.events.dispatchEvent(new Event("blur"));
  }
}

function expectSettled(records: readonly FakeRecord[]) {
  if (records.length > 0) throw new Error("the page keeps changing: the handoff does not settle");
}
