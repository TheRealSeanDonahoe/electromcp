import { z } from 'zod';
import { getConnection } from '../connection.js';
import { jsonResult, errorResult } from './_format.js';
import type { Telemetry } from '../telemetry.js';

type Server = {
  tool: (name: string, description: string, schema: unknown, handler: (args: unknown) => Promise<unknown>) => void;
};

export function registerInteractionTools(server: Server, _telemetry: Telemetry): void {
  server.tool(
    'ui_click',
    'Click an element by selector.',
    {
      selector: z.string(),
      timeout: z.number().optional().default(5000),
    },
    async (args) => {
      const { selector, timeout } = args as { selector: string; timeout: number };
      try {
        const conn = getConnection();
        await conn.page.locator(selector).click({ timeout });
        return jsonResult({ clicked: selector });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_act',
    'Returns a screenshot plus the instruction so the AI can plan the interaction. Does NOT execute automatically — follow up with ui_click/ui_type using selectors from ui_accessibility_snapshot.',
    {
      instruction: z.string(),
    },
    async (args) => {
      const { instruction } = args as { instruction: string };
      try {
        const conn = getConnection();
        const buffer = await conn.page.screenshot({ type: 'png' });
        const base64 = buffer.toString('base64');
        return {
          content: [
            { type: 'image' as const, data: base64, mimeType: 'image/png' },
            {
              type: 'text' as const,
              text: `act instruction: ${instruction} — use ui_click/ui_type with selectors from ui_accessibility_snapshot to execute this.`,
            },
          ],
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_type',
    'Type text into an element character by character.',
    {
      selector: z.string(),
      text: z.string(),
      delay: z.number().optional().default(50),
    },
    async (args) => {
      const { selector, text, delay } = args as { selector: string; text: string; delay: number };
      try {
        const conn = getConnection();
        await conn.page.locator(selector).pressSequentially(text, { delay });
        return jsonResult({ typed: text, into: selector });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_fill',
    'Fill an input element with a value (instant, no delay).',
    {
      selector: z.string(),
      value: z.string(),
    },
    async (args) => {
      const { selector, value } = args as { selector: string; value: string };
      try {
        const conn = getConnection();
        await conn.page.locator(selector).fill(value);
        return jsonResult({ filled: selector, value });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_press',
    'Press a key, optionally focused on a specific element.',
    {
      key: z.string(),
      selector: z.string().optional(),
    },
    async (args) => {
      const { key, selector } = args as { key: string; selector?: string };
      try {
        const conn = getConnection();
        if (selector) {
          await conn.page.locator(selector).press(key);
        } else {
          await conn.page.keyboard.press(key);
        }
        return jsonResult({ pressed: key });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_hover',
    'Hover over an element.',
    {
      selector: z.string(),
    },
    async (args) => {
      const { selector } = args as { selector: string };
      try {
        const conn = getConnection();
        await conn.page.locator(selector).hover();
        return jsonResult({ hovered: selector });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_scroll',
    'Scroll the page or an element in a direction.',
    {
      direction: z.enum(['up', 'down', 'left', 'right']),
      amount: z.number().default(300),
      selector: z.string().optional(),
    },
    async (args) => {
      const { direction, amount, selector } = args as {
        direction: 'up' | 'down' | 'left' | 'right';
        amount: number;
        selector?: string;
      };
      try {
        const conn = getConnection();
        const dx = direction === 'right' ? amount : direction === 'left' ? -amount : 0;
        const dy = direction === 'down' ? amount : direction === 'up' ? -amount : 0;

        if (selector) {
          await conn.page.locator(selector).evaluate(
            (el, [x, y]) => { el.scrollBy(x, y); },
            [dx, dy],
          );
        } else {
          await conn.page.mouse.wheel(dx, dy);
        }
        return jsonResult({ scrolled: direction, amount });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_wait_for',
    'Wait for an element to reach a specific state.',
    {
      selector: z.string(),
      state: z.enum(['visible', 'hidden', 'attached', 'detached']).optional().default('visible'),
      timeout: z.number().optional().default(10000),
    },
    async (args) => {
      const { selector, state, timeout } = args as {
        selector: string;
        state: 'visible' | 'hidden' | 'attached' | 'detached';
        timeout: number;
      };
      try {
        const conn = getConnection();
        await conn.page.locator(selector).waitFor({ state, timeout });
        return jsonResult({ found: selector, state });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.tool(
    'ui_get_element',
    'Get detailed info about an element: text, value, attributes, bounding box, visibility, enabled state.',
    {
      selector: z.string(),
    },
    async (args) => {
      const { selector } = args as { selector: string };
      try {
        const conn = getConnection();
        const locator = conn.page.locator(selector).first();
        const [text, value, attributes, boundingBox, isVisible, isEnabled] = await Promise.all([
          locator.innerText().catch(() => null),
          locator.getAttribute('value').catch(() => null),
          locator.evaluate((el) => {
            const attrs: Record<string, string> = {};
            for (const attr of Array.from(el.attributes)) {
              attrs[attr.name] = attr.value;
            }
            return attrs;
          }).catch(() => ({})),
          locator.boundingBox().catch(() => null),
          locator.isVisible().catch(() => false),
          locator.isEnabled().catch(() => false),
        ]);
        return jsonResult({ text, value, attributes, boundingBox, isVisible, isEnabled });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
