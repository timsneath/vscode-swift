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
import { captureScreenshot } from "../capture";
import { SWIFT_TIMEOUT } from "../workbench";
import { Scenario } from "./scenario";

/** The Run Swift executable button in the editor's title bar, with its tooltip. */
export const runSwiftExecutable: Scenario = {
    name: "runSwiftExecutable",
    asset: "assets/walkthrough/images/runSwiftExecutable.png",
    project: "hello-world",
    deviceScaleFactor: 2,
    async run({ page, workbench, output }) {
        await workbench.openFile("Sources/hello_world/hello_world.swift");
        await workbench.waitForIdle();
        await workbench.clearNotifications();
        const button = workbench.editorAction("Run Swift executable");
        await workbench.hover(button, { timeout: SWIFT_TIMEOUT });
        const tooltip = page
            .locator(".workbench-hover", { hasText: "Run Swift executable" })
            .first();
        await tooltip.waitFor({ state: "visible" });
        await page.waitForTimeout(500);
        // The tooltip says what's under the pointer, so the pointer would only cover the button.
        await captureScreenshot(page, output, { around: [button, tooltip], padding: 12 });
    },
};
