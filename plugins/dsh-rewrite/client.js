/**
 * Client half: puts an edit button beside Copy on the last user message.
 * Editing happens in the message bubble itself; Enter rewrites the turn by
 * forking the conversation before that message, resending the edited text,
 * and archiving the replaced session.
 */
window.__ModuleLoader__.load({
  id: '@just-ai/dsh-rewrite',
  factory(require) {
    const React = require('react');
    const { createPortal } = require('react-dom');
    const h = React.createElement;

    const ICON_ID = 'dsw-icon-edit-outline-regular';
    const STYLE = `
.dsh-rewrite-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.dsh-rewrite-action svg {
  flex: none;
  width: calc(15px + var(--dsh-content-font-delta, 0px));
  height: calc(15px + var(--dsh-content-font-delta, 0px));
}
@media (hover: hover) {
  .dsh-rewrite-action:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}
.dsh-rewrite-action:disabled {
  cursor: default;
  opacity: 0.4;
}
[data-dsh-rewrite-editing-stack][data-dsh-rewrite-editing-stack] {
  width: 100%;
  max-width: none;
  align-items: stretch;
}
[data-dsh-rewrite-editing-actions] {
  display: none !important;
}
[data-message-bubble][data-dsh-rewrite-editing] {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  min-height: 100px;
  padding: 14px 12px 12px 13px;
  border-radius: 20px;
  background: #2c2c2c;
  color: #fff;
  white-space: normal;
  word-break: normal;
  text-align: left;
}
[data-dsh-rewrite-editing] > :not(.dsh-rewrite-body) {
  display: none !important;
}
.dsh-rewrite-body {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
}
.dsh-rewrite-editor {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 40px;
  margin: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: #fff;
  font: inherit;
  font-size: var(--dsh-content-font-size, 14px);
  letter-spacing: inherit;
  line-height: calc(20px + var(--dsh-content-font-delta, 0px));
  resize: none;
  overflow: hidden;
  white-space: pre-wrap;
  word-break: break-word;
  caret-color: #fff;
}
.dsh-rewrite-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
.dsh-rewrite-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  box-sizing: border-box;
  height: 28px;
  min-width: 44px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 10px;
  font: inherit;
  font-size: var(--dsh-content-font-size-secondary, 13px);
  font-weight: 400;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-rewrite-button:disabled {
  cursor: default;
  opacity: 0.5;
}
.dsh-rewrite-cancel {
  background: #333;
  border-color: #434343;
  color: #fff;
}
.dsh-rewrite-send {
  background: #fff;
  border-color: #fff;
  color: #2d2d2d;
}
@media (hover: hover) {
  .dsh-rewrite-cancel:hover:not(:disabled) {
    background: #3a3a3a;
  }
  .dsh-rewrite-send:hover:not(:disabled) {
    background: #f0f0f0;
  }
}
`;

    function isAppendSurface(event) {
      return event.type === 'user/message'
        && (event.surfaceOp === undefined || event.surfaceOp === 'append');
    }

    function isHumanAppend(event) {
      return isAppendSurface(event) && event.data?.source?.kind === 'user';
    }

    /**
     * Plan the fork that removes the turn carrying `messageId`.
     * Returns the inclusive prefix to inherit and the pending inbox ids that
     * prefix still carries, so the child can clear them before the new prompt.
     */
    function planRewrite(events, messageId) {
      const messageIndex = events.findIndex(event => isHumanAppend(event) && event.data.id === messageId);
      if (messageIndex < 0) return undefined;
      const start = events.findLastIndex((event, index) => index < messageIndex && event.type === 'turn/start');
      if (start < 0) return undefined;
      for (let i = start + 1; i < messageIndex; i += 1) {
        if (events[i].type === 'turn/end') return undefined;
      }
      let previousEnd = -1;
      for (let i = start - 1; i >= 0; i -= 1) {
        if (events[i].type === 'turn/end') {
          previousEnd = i;
          break;
        }
      }
      let boundary = previousEnd;
      for (let i = previousEnd + 1; i < start; i += 1) {
        const event = events[i];
        if (event.type === 'agent/inbox/spliced' || isAppendSurface(event)) break;
        boundary = i;
      }
      if (boundary < 0) return undefined;
      const queues = { 'next-turn': [], 'next-step': [] };
      for (let i = 0; i <= boundary; i += 1) {
        const event = events[i];
        if (event.type !== 'agent/inbox/spliced') continue;
        const queue = queues[event.data.target];
        if (queue === undefined) continue;
        const startAt = event.data.start ?? 0;
        const removedCount = event.data.removedCount ?? 0;
        const inserted = event.data.inserted ?? [];
        queue.splice(startAt, removedCount, ...inserted.map(message => message.id));
      }
      return {
        atSeq: events[boundary].seq,
        pending: [...queues['next-turn'], ...queues['next-step']],
      };
    }

    /** Only non-empty pure-text messages can be rewritten without losing attachments. */
    function extractEditableText(content) {
      if (!Array.isArray(content) || content.length === 0) return undefined;
      let text = '';
      for (const block of content) {
        if (block?.type !== 'text' || typeof block.text !== 'string') return undefined;
        text += block.text;
      }
      return text.trim() === '' ? undefined : text;
    }

    function findCurrentAndLast(order, nodes, messageId) {
      let current;
      let last;
      for (const key of order) {
        const node = nodes.get(key);
        if (node === undefined) continue;
        if (node.kind === 'user' || node.kind === 'steering') last = node;
        if (node.kind === 'user' && node.data.messageId === messageId) current = node;
      }
      return { current, isLast: current !== undefined && last === current };
    }

    function createRewriteAction(ctx) {
      return function RewriteAction({
        messageId, sessionId, useChat, useAccess, useSessionAccess, useSessions,
      }) {
        const order = useChat(snapshot => snapshot.order);
        const nodes = useChat(snapshot => snapshot.nodes);
        const allowed = useAccess('session/fork')
          && useAccess('session/prompt')
          && useAccess('session/selectModel')
          && useAccess('session/updateQueue')
          && useSessionAccess(sessionId, 'workspace/archiveSession');
        const origin = useSessions(snapshot => snapshot.byId[sessionId]?.origin);
        const { current, isLast } = findCurrentAndLast(order, nodes, messageId);
        const originalText = current === undefined ? undefined : extractEditableText(current.data.content);
        const eligible = allowed
          && origin !== 'subagent'
          && origin !== 'side'
          && isLast
          && originalText !== undefined;

        const [editing, setEditing] = React.useState(false);
        const [value, setValue] = React.useState('');
        const [busy, setBusy] = React.useState(false);
        const buttonRef = React.useRef(null);
        const bubbleRef = React.useRef(null);
        const stackRef = React.useRef(null);
        const actionsRef = React.useRef(null);
        const textareaRef = React.useRef(null);
        const mounted = React.useRef(true);

        React.useEffect(() => () => { mounted.current = false; }, []);

        React.useEffect(() => {
          if (!eligible && editing) {
            setEditing(false);
            setBusy(false);
          }
        }, [eligible, editing]);

        React.useEffect(() => {
          if (!editing) return undefined;
          const bubble = bubbleRef.current;
          const stack = stackRef.current;
          const actions = actionsRef.current;
          return () => {
            bubble?.removeAttribute('data-dsh-rewrite-editing');
            stack?.removeAttribute('data-dsh-rewrite-editing-stack');
            actions?.removeAttribute('data-dsh-rewrite-editing-actions');
          };
        }, [editing]);

        React.useLayoutEffect(() => {
          if (!editing) return;
          const textarea = textareaRef.current;
          if (textarea === null) return;
          textarea.focus();
          textarea.setSelectionRange(textarea.value.length, textarea.value.length);
        }, [editing]);

        React.useLayoutEffect(() => {
          if (!editing) return;
          const textarea = textareaRef.current;
          if (textarea === null) return;
          textarea.style.height = 'auto';
          textarea.style.height = `${textarea.scrollHeight}px`;
        }, [editing, value]);

        if (!eligible && !editing) return null;

        function startEditing() {
          if (editing) {
            textareaRef.current?.focus();
            return;
          }
          const button = buttonRef.current;
          const row = button?.closest('[data-chat-flow-kind="user"]') ?? button?.closest('[data-chat-flow-key]');
          const bubble = row?.querySelector('[data-message-bubble]');
          if (bubble === null || bubble === undefined || originalText === undefined) return;
          bubbleRef.current = bubble;
          stackRef.current = bubble.parentElement;
          actionsRef.current = button.closest('[data-clock]');
          bubble.setAttribute('data-dsh-rewrite-editing', '');
          stackRef.current?.setAttribute('data-dsh-rewrite-editing-stack', '');
          actionsRef.current?.setAttribute('data-dsh-rewrite-editing-actions', '');
          setValue(originalText);
          setBusy(false);
          setEditing(true);
        }

        function cancelEditing() {
          if (busy) return;
          setEditing(false);
          setBusy(false);
        }

        async function submit() {
          const text = value;
          if (busy || text.trim() === '') return;
          setBusy(true);
          try {
            const binding = ctx.sessions.binding(sessionId);
            if (binding === undefined) throw new Error('session is not open');
            const events = [];
            for (const entry of binding.eventSource.getSnapshot().entries) {
              if (entry.type === 'event') events.push(entry.event);
            }
            const plan = planRewrite(events, messageId);
            if (plan === undefined) throw new Error('message cannot be rewritten');
            const childId = await ctx.sessions.fork({ sessionId, atSeq: plan.atSeq });
            const modelSelection = binding.session.projections.faceOf('modelSelection').getSnapshot();
            const selectedModel = modelSelection?.next ?? modelSelection?.lastUsed;
            if (selectedModel?.provider !== undefined && selectedModel?.model !== undefined) {
              const selected = await ctx.remote.session.selectModel({
                sessionId: childId,
                provider: selectedModel.provider,
                model: selectedModel.model,
                ...(selectedModel.reasoningEffort === undefined
                  ? {}
                  : { reasoningEffort: selectedModel.reasoningEffort }),
              });
              if (!selected.ok) throw new Error(selected.error.message);
            }
            for (const itemId of plan.pending) {
              const removed = await ctx.remote.session.updateQueue({
                sessionId: childId, itemId, action: { kind: 'remove' },
              });
              if (!removed.ok) throw new Error(removed.error.message);
            }
            const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
            const sent = await ctx.remote.session.prompt({
              requestId: globalThis.crypto.randomUUID(),
              sessionId: childId,
              mode: 'queue',
              content: [{ type: 'text', text }],
              ...(timeZone === undefined ? {} : { clientTimeZone: timeZone }),
            });
            if (!sent.ok) throw new Error(sent.error.message);
            try {
              await ctx.uiWorkspace.archiveSession(sessionId, { stopActivity: true });
            } catch (error) {
              console.error('[dsh-rewrite] could not archive the original session', error);
            }
            const viewed = Object.values(ctx.sessions.list.getSnapshot().byId)
              .find(row => (row.retainedBy.mainView ?? 0) > 0)?.id;
            if (viewed === undefined || viewed === sessionId) ctx.uiWorkspace.openSession(childId);
            if (mounted.current) {
              setEditing(false);
              setBusy(false);
            }
          } catch (error) {
            console.error('[dsh-rewrite] could not rewrite the message', error);
            if (mounted.current) setBusy(false);
          }
        }

        const button = h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'dsh-rewrite-action',
          'aria-label': 'Edit message',
          disabled: busy,
          onClick: startEditing,
        }, h('svg', { width: 16, height: 16, 'aria-hidden': true }, h('use', { href: `#${ICON_ID}` })));

        if (!editing || bubbleRef.current === null) return button;

        const body = h('div', { className: 'dsh-rewrite-body' },
          h('textarea', {
            ref: textareaRef,
            className: 'dsh-rewrite-editor',
            value,
            rows: 1,
            readOnly: busy,
            spellCheck: true,
            'aria-label': 'Edit message',
            onChange: event => setValue(event.target.value),
            onKeyDown: event => {
              if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                cancelEditing();
                return;
              }
              if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                event.stopPropagation();
                void submit();
              }
            },
          }),
          h('div', { className: 'dsh-rewrite-footer' },
            h('button', {
              type: 'button',
              className: 'dsh-rewrite-button dsh-rewrite-cancel',
              disabled: busy,
              onClick: cancelEditing,
            }, '取消'),
            h('button', {
              type: 'button',
              className: 'dsh-rewrite-button dsh-rewrite-send',
              disabled: busy,
              onClick: () => { void submit(); },
            }, '发送'),
          ),
        );

        return h(React.Fragment, null, button, createPortal(body, bubbleRef.current));
      };
    }

    const plugin = {
      inject: ['slots', 'sessions', 'remote', 'remote.session', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-dsh-rewrite-style', '');
          style.textContent = STYLE;
          document.head.appendChild(style);
          return () => { style.remove(); };
        }, 'dsh-rewrite: styles');

        const RewriteAction = createRewriteAction(ctx);
        ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
          name: 'conversation.chat.user-actions',
          id: 'dsh-rewrite',
          order: 10,
        }, RewriteAction));
      },
    };

    if (globalThis.__DSH_REWRITE_TEST__) {
      plugin.__test = { planRewrite, extractEditableText, findCurrentAndLast };
    }
    return plugin;
  },
});
