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
import { Scenario } from "./scenario";

/**
 * The Swift Project view for Vapor, with its targets and tasks expanded. Vapor has about 20 direct
 * dependencies, enough to fill the view on their own, so the Dependencies section stays collapsed.
 */
export const projectPanel: Scenario = {
    name: "projectPanel",
    asset: "assets/readme/projectPanel.png",
    project: "vapor",
    sidebarWidth: 340,
    async run({ page, workbench, output }) {
        await workbench.openFile("Sources/Vapor/Application.swift");
        await workbench.collapseView("vapor");
        await workbench.collapseView("Outline");
        await workbench.collapseView("Timeline");
        await workbench.expandView("Swift Project");
        await workbench.expandTreeItem("Targets", "Swift Project");
        await workbench.expandTreeItem("Tasks", "Swift Project");
        // Wait for a target and a task, so that both sections have loaded.
        await workbench.treeItem("Vapor", "Swift Project").first().waitFor({ state: "visible" });
        await workbench
            .treeItem("Build All", "Swift Project")
            .first()
            .waitFor({ state: "visible" });
        await workbench.waitForIdle();
        await workbench.hidePanel();
        await workbench.clearNotifications();
        await workbench.focusEditor();
        await captureScreenshot(page, output);
    },
};
