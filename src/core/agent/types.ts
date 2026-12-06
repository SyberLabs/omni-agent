// A tab is a live disposable browser page with its own session, under the caller's control.

export type JsonSchema = {
    type: string;
    description?: string;
    properties?: Record<string, JsonSchema>;
    required?: string[];
    additionalProperties?: boolean;
    enum?: string[];
    items?: JsonSchema;
};

export type Affordance = {
    id: string;
    description: string;
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    mutates: string[];
    inputSchema: JsonSchema;
    keyRequired: false;
};

export type PageLink = { href: string; text: string };

export type Actionable = {
    ref: string;
    role: 'button' | 'link' | 'textbox' | 'checkbox' | 'combobox';
    name: string;
    href?: string;
    value?: string;
    actions: Array<'click' | 'type'>;
    selector?: string;
};

export type AgentTab = {
    id: string;
    title: string;
    url: string;
    text: string;
    links: PageLink[];
    actions: Actionable[];
    screenshot: string;
    createdAt: number;
    updatedAt: number;
};

/** What to act on: a snapshot ref, or a CSS selector fallback. */
export type Target = { kind: 'ref'; ref: string } | { kind: 'selector'; selector: string };

export type PageAct =
    | { kind: 'navigate'; url: string }
    | { kind: 'click'; target: Target }
    | { kind: 'type'; target: Target; text: string };

export type HandlerResult = { status: number; body: Record<string, unknown> };
