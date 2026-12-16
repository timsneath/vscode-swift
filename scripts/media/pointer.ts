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
/// <reference lib="dom" />
import { Page } from "playwright-core";

/**
 * Adds an arrow pointer that follows the mouse to the page. It's hidden until the mouse first
 * moves, and window.capturePointer can hide it, such as while the sidebar is resized. This runs
 * in the page, so it can only use what's available there.
 */
function installPointer(): void {
    const target = window as unknown as {
        capturePointer?: { setVisible(visible: boolean): void };
    };
    if (target.capturePointer !== undefined) {
        return;
    }
    const install = () => {
        const namespace = "http://www.w3.org/2000/svg";
        const pointer = document.createElementNS(namespace, "svg");
        pointer.setAttribute("width", "14");
        pointer.setAttribute("height", "21");
        pointer.setAttribute("viewBox", "0 0 14 21");
        pointer.style.cssText =
            "position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; " +
            "display: none; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.5));";
        const arrow = document.createElementNS(namespace, "path");
        arrow.setAttribute("d", "M1 1 L1 17 L5 13 L8 20 L10.5 19 L7.5 12 L13 12 Z");
        arrow.setAttribute("fill", "white");
        arrow.setAttribute("stroke", "black");
        arrow.setAttribute("stroke-width", "1.2");
        arrow.setAttribute("stroke-linejoin", "round");
        pointer.appendChild(arrow);
        document.documentElement.appendChild(pointer);

        let moved = false;
        let visible = true;
        document.addEventListener(
            "mousemove",
            event => {
                moved = true;
                pointer.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
                pointer.style.display = visible ? "block" : "none";
            },
            true
        );
        target.capturePointer = {
            setVisible(value: boolean) {
                visible = value;
                pointer.style.display = visible && moved ? "block" : "none";
            },
        };
    };
    if (document.documentElement) {
        install();
    } else {
        document.addEventListener("DOMContentLoaded", install);
    }
}

/**
 * Returns the source of a script that installs the pointer. Functions compiled by tsx can call a
 * __name helper that doesn't exist in the page, so the script defines one before running.
 */
export function pointerScript(): string {
    return `var __name = target => target;\n(${installPointer.toString()})();`;
}

/** Shows or hides the pointer that pointerScript draws in the page. */
export async function setPointerVisible(page: Page, visible: boolean): Promise<void> {
    await page.evaluate(`window.capturePointer?.setVisible(${visible})`);
}
