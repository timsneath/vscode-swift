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
import { createHash } from "crypto";
import { access, appendFile, mkdir, readFile, rm, writeFile } from "fs/promises";
import * as os from "os";
import * as path from "path";

import { exec } from "../lib/utilities";

/** The projects that scenarios can open. */
export type ProjectName = "hello-world" | "SlothCreator" | "vapor";

/**
 * The release of Vapor used for the test recording. Vapor 4 still uses XCTest, as the original
 * recording did.
 */
const VAPOR_VERSION = "4.122.4";

/**
 * Apple's SlothCreator sample, from "SlothCreator: Building DocC documentation in Xcode". It's
 * downloaded rather than added to this repository, and checked against this checksum so that
 * every capture uses the same files. If Apple republishes it, update both.
 */
/** The SlothCreator sources that use SwiftUI, which only Apple's platforms have. */
const SLOTH_CREATOR_SWIFTUI_SOURCES = [
    "Sources/SlothCreator/Viewing/HabitatView.swift",
    "Sources/SlothCreator/Viewing/Image+initWithSloth.swift",
    "Sources/SlothCreator/Viewing/PowerPicker.swift",
    "Sources/SlothCreator/Viewing/SlothView.swift",
];

const SLOTH_CREATOR = {
    url: "https://docs-assets.developer.apple.com/published/f8c6b4c6c9eb/SlothCreatorBuildingDocCDocumentationInXcode.zip",
    sha256: "d772e754af8e096b8bd3e1b386d0465ac192a164944ab59ccf8fef3a2dbff418",
};

/**
 * Where projects are made, so that their paths look like the ones people have. A capture run
 * creates it, and removes it at the end.
 */
export const SOURCE_DIR = path.join(os.homedir(), "swift");

/**
 * Returns the path for a new project in SOURCE_DIR, failing if something is already there so
 * that a capture run never changes or removes a folder it didn't make.
 */
export async function newSourceFolder(name: string): Promise<string> {
    const folder = path.join(SOURCE_DIR, name);
    if (await exists(folder)) {
        throw new Error(
            `${folder} already exists. Move it, or remove it if an earlier capture run left it behind.`
        );
    }
    return folder;
}

/**
 * Prepares the projects that scenarios open, building each one before VS Code starts so that
 * recordings don't spend their time waiting for a first build. Each project is only prepared
 * if a selected scenario needs it.
 */
export class Projects {
    private readonly prepared = new Map<ProjectName, Promise<string>>();
    private readonly created: string[] = [];

    /**
     * @param cacheDir A folder that persists between runs, for projects that are slow to prepare.
     * @param log Reports progress.
     */
    constructor(
        private readonly cacheDir: string,
        private readonly log: (message: string) => Promise<void>
    ) {}

    /** Returns the folder of the given project, preparing it the first time it's needed. */
    folder(name: ProjectName): Promise<string> {
        let folder = this.prepared.get(name);
        if (folder === undefined) {
            folder = this.prepare(name);
            this.prepared.set(name, folder);
        }
        return folder;
    }

    /** Removes the projects made in SOURCE_DIR for this run. */
    async remove() {
        for (const folder of this.created) {
            await rm(folder, { force: true, recursive: true });
        }
    }

    private async newFolder(name: string): Promise<string> {
        const folder = await newSourceFolder(name);
        this.created.push(folder);
        return folder;
    }

    private async prepare(name: ProjectName): Promise<string> {
        switch (name) {
            case "hello-world":
                return await this.prepareHelloWorld();
            case "SlothCreator":
                return await this.prepareSlothCreator();
            case "vapor":
                return await this.prepareVapor();
        }
    }

    /** Creates the package that Create New Project makes from the Executable template. */
    private async prepareHelloWorld(): Promise<string> {
        const folder = await this.newFolder("hello-world");
        await mkdir(folder);
        await exec("swift", ["package", "init", "--type", "executable", "--name", "hello-world"], {
            cwd: folder,
        });
        await exec("swift", ["build", "--package-path", folder]);
        return folder;
    }

    /**
     * Unpacks the SlothCreator sample, downloading it into the cache the first time, and builds
     * it. The sample includes its git history, as it did in the original recording.
     */
    private async prepareSlothCreator(): Promise<string> {
        const archive = path.join(this.cacheDir, path.basename(SLOTH_CREATOR.url));
        if (!(await exists(archive))) {
            await this.log(`Downloading ${SLOTH_CREATOR.url}...`);
            const response = await fetch(SLOTH_CREATOR.url);
            if (!response.ok) {
                throw new Error(
                    `Couldn't download ${SLOTH_CREATOR.url}: ${response.status} ${response.statusText}`
                );
            }
            const data = Buffer.from(await response.arrayBuffer());
            checkSlothCreator(data, SLOTH_CREATOR.url);
            await mkdir(this.cacheDir, { recursive: true });
            await writeFile(archive, data);
        } else {
            checkSlothCreator(await readFile(archive), archive);
        }
        const folder = await this.newFolder("SlothCreator");
        await mkdir(folder);
        await exec("unzip", ["-q", archive, "-d", folder]);
        // The sample's .gitignore is for Xcode, so source control would count every file that
        // SwiftPM builds as a change. Excluding them here leaves the sample's own files as they are.
        await appendFile(path.join(folder, ".git", "info", "exclude"), "/.build/\n");
        if (process.platform !== "darwin") {
            await skipSwiftUISources(folder);
        }
        await exec("swift", ["build", "--package-path", folder]);
        return folder;
    }

    /**
     * Clones Vapor into the cache, or resets an earlier clone, and builds it with code coverage
     * the first time. Building and testing Vapor takes several minutes, so the build is kept.
     */
    private async prepareVapor(): Promise<string> {
        const folder = path.join(this.cacheDir, "vapor");
        const marker = path.join(folder, ".build", `capture-warmed-${VAPOR_VERSION}`);
        if (!(await exists(path.join(folder, ".git")))) {
            await mkdir(this.cacheDir, { recursive: true });
            await exec("git", [
                "clone",
                "--depth",
                "1",
                "--branch",
                VAPOR_VERSION,
                "https://github.com/vapor/vapor.git",
                folder,
            ]);
        } else {
            // Remove anything a previous capture added, such as .vscode, but keep the build.
            await exec("git", ["-C", folder, "reset", "--hard", "--quiet"]);
            await exec("git", ["-C", folder, "clean", "-fdx", "--quiet", "-e", ".build"]);
        }
        if (!(await exists(marker))) {
            await this.log(`Building and testing Vapor ${VAPOR_VERSION} with code coverage...`);
            // Run the tests once with coverage, which is how the extension builds them for a
            // coverage run, so the recorded run can reuse this build. If a test fails here, it
            // would fail in the recording too, so stop.
            await exec("swift", ["test", "--enable-code-coverage", "--package-path", folder]);
            await writeFile(marker, "");
        }
        return folder;
    }
}

/**
 * Leaves SlothCreator's SwiftUI views out of the build, so that it builds where there's no
 * SwiftUI, and the documentation preview can resolve links to its other symbols. The recording
 * doesn't show these files, and git is told to ignore the change, so source control stays clean.
 */
async function skipSwiftUISources(folder: string) {
    for (const source of SLOTH_CREATOR_SWIFTUI_SOURCES) {
        const file = path.join(folder, source);
        const contents = await readFile(file, "utf8");
        await writeFile(file, `#if canImport(SwiftUI)\n${contents}\n#endif\n`);
    }
    await exec("git", [
        "-C",
        folder,
        "update-index",
        "--skip-worktree",
        ...SLOTH_CREATOR_SWIFTUI_SOURCES,
    ]);
}

/** Fails unless the data is the SlothCreator sample that the captures were made with. */
function checkSlothCreator(data: Buffer, source: string) {
    const sha256 = createHash("sha256").update(data).digest("hex");
    if (sha256 !== SLOTH_CREATOR.sha256) {
        throw new Error(
            `${source} has the SHA-256 checksum ${sha256}, not ${SLOTH_CREATOR.sha256}. ` +
                "If Apple has republished the sample, update SLOTH_CREATOR in projects.ts."
        );
    }
}

async function exists(file: string): Promise<boolean> {
    return await access(file).then(
        () => true,
        () => false
    );
}
