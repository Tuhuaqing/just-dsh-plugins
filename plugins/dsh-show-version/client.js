/**
 * Client half: shows the running DSH version inside the sidebar's account button.
 *
 * DSH exposes no slot inside the account row, so this plugin registers a zero-size anchor in
 * `sidebar.footer.action` (always mounted with the sidebar foot) and, from there, attaches one
 * element it owns to the row that holds the account button. Everything it touches is restored
 * on cleanup. The version yields to any element DSH itself places in that row (update button,
 * connection status): when a sibling of the account button is visible, nothing is shown.
 */
window.__ModuleLoader__.load({
  id: '@just-ai/dsh-show-version',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const OWN_ATTR = 'data-dsh-show-version';
    const PADDING_ATTR = 'data-dsh-show-version-padding';
    const RIGHT_INSET = 10; // px between the version and the row's right edge
    const GAP = 8; // px kept between the account label and the version

    /** The running release, as injected by the Host into the boot graph. */
    function readVersion() {
      const boot = window.__DSH_BOOT__;
      const fromBoot = boot && boot.release && boot.release.version;
      if (typeof fromBoot === 'string' && fromBoot !== '') return fromBoot;
      try {
        // eslint-disable-next-line no-undef
        const fromEnv = typeof process !== 'undefined' && process.env && process.env.DSH_CLIENT_VERSION;
        if (typeof fromEnv === 'string' && fromEnv !== '') return fromEnv;
      } catch (_error) { /* no build metadata */ }
      return undefined;
    }

    function isVisible(element) {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden';
    }

    /** The foot's Settings area: the next sibling of the footer-actions container that holds `node`. */
    function findSettingsArea(node) {
      for (let el = node.parentElement, depth = 0; el && depth < 4; el = el.parentElement, depth += 1) {
        const next = el.nextElementSibling;
        if (next && next.querySelector('button[aria-haspopup]')) return next;
      }
      return null;
    }

    function Anchor({ wide }) {
      const anchor = React.useRef(null);
      React.useEffect(() => {
        const version = readVersion();
        const node = anchor.current;
        const area = node ? findSettingsArea(node) : null;
        if (!wide || version === undefined || !area) return undefined;

        const label = document.createElement('span');
        label.setAttribute(OWN_ATTR, '');
        label.setAttribute('aria-hidden', 'true');
        label.textContent = `v${version.replace(/^v/i, '')}`;
        Object.assign(label.style, {
          position: 'absolute',
          insetInlineEnd: `${RIGHT_INSET}px`,
          top: '50%',
          transform: 'translateY(-50%)',
          display: 'none',
          maxWidth: '40%',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
          userSelect: 'none',
          fontSize: '12px',
          lineHeight: '18px',
          fontVariantNumeric: 'tabular-nums',
          color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
        });

        let reserved = null; // the account button whose end padding we widened
        let positioned = null; // the row whose `position` we set

        function setDisplay(value) {
          if (label.style.display !== value) label.style.display = value;
        }

        function release() {
          if (reserved) {
            const original = reserved.getAttribute(PADDING_ATTR);
            reserved.style.paddingInlineEnd = original === null ? '' : original;
            reserved.removeAttribute(PADDING_ATTR);
            reserved = null;
          }
          if (positioned) {
            positioned.style.position = '';
            positioned = null;
          }
          setDisplay('none');
        }

        /** Idempotent: re-evaluates placement and conflicts, writing only on change. */
        function sync() {
          const row = area.firstElementChild;
          const trigger = row && row !== label ? row.querySelector('button[aria-haspopup]') : null;
          const account = trigger && Array.from(row.children).find(child => child !== label && child.contains(trigger));
          if (!trigger || !account) {
            release();
            return;
          }
          // DSH's own element in this row (update button, connection status) wins.
          const conflict = Array.from(row.children).some(child => child !== account && child !== label && isVisible(child));
          if (conflict) {
            release();
            return;
          }
          if (label.parentElement !== row) row.appendChild(label);
          if (!positioned && getComputedStyle(row).position === 'static') {
            row.style.position = 'relative';
            positioned = row;
          }
          setDisplay('block');
          if (reserved !== trigger) {
            if (reserved) release();
            trigger.setAttribute(PADDING_ATTR, trigger.style.paddingInlineEnd);
            reserved = trigger;
            setDisplay('block');
          }
          // Keep a long account name from running underneath the version.
          const padding = `${Math.ceil(label.offsetWidth + RIGHT_INSET + GAP)}px`;
          if (trigger.style.paddingInlineEnd !== padding) trigger.style.paddingInlineEnd = padding;
        }

        let frame = 0;
        const schedule = () => {
          if (frame) return;
          frame = requestAnimationFrame(() => { frame = 0; sync(); });
        };
        sync();
        const observer = new MutationObserver(schedule);
        observer.observe(area, {
          childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'],
        });
        return () => {
          observer.disconnect();
          if (frame) cancelAnimationFrame(frame);
          release();
          label.remove();
        };
      }, [wide]);
      return h('span', { ref: anchor, 'aria-hidden': true, style: { display: 'none' } });
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action', id: 'dsh-show-version', order: 1000,
        }, Anchor));
      },
    };
  },
});
