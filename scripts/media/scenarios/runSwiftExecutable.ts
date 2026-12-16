//===----------------------------------------------------------------------===//
//
// This source file is part of the VS Code Swift open source project
//
// Copyright (c) 2026 the VS Code Swift project authors
// Licensed under Apache License v2.0
//
// See LICENSE.txt for license information
// See CONTRIBUTORS.txt for the list of VS Code Swift project authors
//
// SPDX-License-Identifier: Apache-2.0
//
//===----------------------------------------------------------------------===//
import { Locator, Page } from "playwright-core";

import { captureScreenshot } from "../capture";
import { SWIFT_TIMEOUT } from "../workbench";
import { Scenario } from "./scenario";

/**
 * The menu of the Run and Debug button in the editor's title bar, with Run Swift executable
 * highlighted. The extension adds Run Swift executable and Debug Swift executable to the
 * button, which shows one of them, and lists both in its menu.
 */
export const runSwiftExecutable: Scenario = {
    name: "runSwiftExecutable",
    asset: "assets/walkthrough/images/runSwiftExecutable.png",
    project: "hello-world",
    deviceScaleFactor: 2,
    settings: {
        // On macOS, VS Code shows the menu as a native menu by default, which macOS draws
        // outside the window, where it can't be clicked or captured. This draws it in the window.
        "window.menuStyle": "custom",
    },
    async run({ page, workbench, output }) {
        await workbench.openFile("Sources/hello_world/hello_world.swift");
        await workbench.waitForIdle();
        await workbench.clearNotifications();
        // The button shows Run Swift executable or Debug Swift executable, with a chevron
        // beside it that opens the menu.
        const button = page
            .locator(".editor-actions .action-item", {
                has: page.locator(
                    '.action-label[aria-label^="Debug Swift executable"], ' +
                        '.action-label[aria-label^="Run Swift executable"]'
                ),
            })
            .first();
        await button.waitFor({ state: "visible", timeout: SWIFT_TIMEOUT });
        await workbench.click(button.locator(".action-label").last());
        const menu = page.locator(".monaco-menu-container").first();
        await menu.waitFor({ state: "visible" });
        const run = menu.locator(".action-item", { hasText: "Run Swift executable" }).first();
        await workbench.hover(run);
        // The menu highlights the item it has focused. Moving the pointer onto an item focuses
        // it on macOS, but not always on Linux, so move the focus with the arrow keys, as the
        // menu itself does, until Run Swift executable has it.
        const focused = menu.locator(".action-item.focused", { hasText: "Run Swift executable" });
        for (let step = 0; step < 3 && (await focused.count()) === 0; step++) {
            await page.keyboard.press("ArrowDown");
            await page.waitForTimeout(150);
        }
        await page.waitForTimeout(400);
        await recordFocusEvents(page);
        await checkHighlighted(menu, "before the screenshot");
        await captureScreenshot(page, output, { around: [button, menu], padding: 12 });
        await checkHighlighted(menu, "after the screenshot");
        await page.keyboard.press("Escape");
    },
};

/**
 * Fails unless the menu draws Run Swift executable highlighted: marked as focused, with a
 * different background from the other items. The error lists each item's classes and colors.
 */
async function checkHighlighted(menu: Locator, when: string): Promise<void> {
    const events = await menu
        .page()
        .evaluate(() => (window as unknown as { captureEvents?: string[] }).captureEvents ?? []);
    const items = await menu.locator(".action-item").evaluateAll(elements =>
        elements.map(element => ({
            text: element.textContent?.trim() ?? "",
            classes: element.className,
            background: getComputedStyle(element.querySelector(".action-menu-item") ?? element)
                .backgroundColor,
        }))
    );
    const highlighted = items.find(item => item.text.startsWith("Run Swift executable"));
    const others = items.filter(item => item !== highlighted && item.text !== "");
    if (
        highlighted === undefined ||
        !highlighted.classes.includes("focused") ||
        others.some(item => item.background === highlighted.background)
    ) {
        throw new Error(
            `Run Swift executable wasn't highlighted in the menu ${when}. Its items are: ` +
                `${JSON.stringify(items)}. Since just before the screenshot, the page saw: ` +
                (events.length > 0 ? events.join(", ") : "no focus, visibility or mouse events")
        );
    }
}

/**
 * Records the focus, visibility and mouse events that could clear the menu's highlight, so that
 * if it's cleared, checkHighlighted can say what cleared it.
 */
async function recordFocusEvents(page: Page): Promise<void> {
    await page.evaluate(() => {
        const events: string[] = [];
        (window as unknown as { captureEvents?: string[] }).captureEvents = events;
        const describe = (target: EventTarget | null) =>
            target instanceof Element ? target.className || target.tagName : String(target);
        window.addEventListener("blur", () => events.push("window blur"));
        window.addEventListener("focus", () => events.push("window focus"));
        document.addEventListener("visibilitychange", () =>
            events.push(`visibility ${document.visibilityState}`)
        );
        document.addEventListener(
            "focusout",
            event => events.push(`focusout from ${describe(event.target)}`),
            true
        );
        document.addEventListener(
            "mouseout",
            event => events.push(`mouseout to ${describe(event.relatedTarget)}`),
            true
        );
    });
}
