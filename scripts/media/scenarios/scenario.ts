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
import { Page } from "playwright-core";

import { ProjectName } from "../projects";
import { Workbench } from "../workbench";

export interface ScenarioContext {
    page: Page;
    workbench: Workbench;
    /** The file to write the capture to. */
    output: string;
    /** A folder, ignored by git, for extra files that help review a capture. */
    reviewDir: string;
    /**
     * Returns the path for a project that the scenario makes in SOURCE_DIR, which is removed
     * once VS Code has closed.
     */
    newSourceFolder(name: string): Promise<string>;
}

/** A single screenshot or recording. */
export interface Scenario {
    name: string;
    /** Where the capture is saved, relative to the repository root. */
    asset: string;
    /** The project to open, or undefined to start with an empty window. */
    project?: ProjectName;
    /**
     * The width of the sidebar in CSS pixels, to match the capture that this one replaces. With
     * a zoom level, CSS pixels aren't the same size as the window's.
     */
    sidebarWidth?: number;
    /** Settings to add to the ones every capture uses. */
    settings?: Record<string, unknown>;
    /**
     * The executable product of the project that the scenario runs with the debugger. Before the
     * scenario starts, the run checks that LLDB can launch it, because when LLDB can't, VS Code
     * only shows a dialog partway through the recording.
     */
    debuggedProduct?: string;
    run(context: ScenarioContext): Promise<void>;
}
