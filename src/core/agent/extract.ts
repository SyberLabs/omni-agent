// In-page scripts, as strings so CDP and the Playwright test adapter can both evaluate them.

import type { Actionable, PageLink } from './types';
import { str } from './util';

export const PAGE_TEXT_SOURCE =
    '({ title: document.title, url: location.href, text: document.body ? document.body.innerText : "" })';

export const EXTRACT_ACTIONS_SOURCE = `(() => {
    const nodes = [
        ...document.querySelectorAll('a[href], button, input:not([type="hidden"]), textarea, select')
    ].filter((el) => {
        const node = el;
        if (node.hidden || node.getAttribute('hidden') !== null) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        return true;
    });

    const escape = (value) =>
        typeof CSS !== 'undefined' && CSS.escape
            ? CSS.escape(value)
            : value.replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');

    function roleOf(el) {
        const tag = el.tagName.toLowerCase();
        const type = (el.getAttribute('type') || '').toLowerCase();
        if (tag === 'a') return 'link';
        if (tag === 'button' || type === 'button' || type === 'submit') return 'button';
        if (type === 'checkbox') return 'checkbox';
        if (tag === 'select') return 'combobox';
        return 'textbox';
    }

    function nameOf(el) {
        const aria = el.getAttribute('aria-label');
        if (aria) return aria.trim();
        if (el.id) {
            const labelled = document.querySelector('label[for="' + el.id + '"]');
            if (labelled && labelled.textContent) return labelled.textContent.trim();
        }
        const wrapped = el.closest('label');
        if (wrapped) {
            const clone = wrapped.cloneNode(true);
            clone.querySelectorAll('input, textarea, select, button').forEach((n) => n.remove());
            const labelText = clone.textContent && clone.textContent.trim();
            if (labelText) return labelText;
        }
        const placeholder = el.getAttribute('placeholder');
        if (placeholder) return placeholder.trim();
        const text = el.textContent && el.textContent.trim();
        if (text) return text.slice(0, 80);
        return el.getAttribute('name') || el.id || el.tagName.toLowerCase();
    }

    function selectorOf(el, index) {
        if (el.id) return '#' + escape(el.id);
        const name = el.getAttribute('name');
        const tag = el.tagName.toLowerCase();
        if (name) return tag + '[name="' + escape(name) + '"]';
        return tag + '[data-omni-ref="e' + index + '"]';
    }

    return nodes.slice(0, 40).map((el, i) => {
        const ref = 'e' + (i + 1);
        el.setAttribute('data-omni-ref', ref);
        const href = el.tagName.toLowerCase() === 'a' ? el.href : '';
        const value = 'value' in el ? String(el.value || '') : '';
        return {
            ref: ref,
            role: roleOf(el),
            name: nameOf(el),
            href: href,
            value: value,
            selector: selectorOf(el, i + 1)
        };
    });
})()`;

const ROLES: Array<Actionable['role']> = ['button', 'link', 'textbox', 'checkbox', 'combobox'];

function toAction(item: unknown): Actionable[] {
    const role = ROLES.find((known) => known === str(item, 'role'));
    if (role === undefined) return [];
    const action: Actionable = {
        ref: str(item, 'ref'),
        role,
        name: str(item, 'name'),
        actions: role === 'textbox' ? ['type'] : ['click'],
        selector: str(item, 'selector')
    };
    const href = str(item, 'href');
    const value = str(item, 'value');
    if (href !== '') action.href = href;
    if (value !== '') action.value = value;
    return [action];
}

/** Validate what EXTRACT_ACTIONS_SOURCE returned. */
export function actionsFromRaw(raw: unknown): Actionable[] {
    return Array.isArray(raw) ? raw.flatMap(toAction) : [];
}

export function linksFromActions(actions: Actionable[]): PageLink[] {
    return actions.flatMap((action) =>
        action.role === 'link' && action.href !== undefined ? [{ href: action.href, text: action.name }] : []
    );
}
