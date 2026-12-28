import org.jetbrains.intellij.platform.gradle.TestFrameworkType

plugins {
    id("java")
    id("org.jetbrains.kotlin.jvm") version "2.1.20"
    id("org.jetbrains.intellij.platform") version "2.6.0"
}

group = "com.drift.esports"
version = "1.1.0"

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
    }
}

dependencies {
    implementation("com.google.code.gson:gson:2.11.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.junit.jupiter:junit-jupiter:5.11.4")
    testRuntimeOnly("org.junit.vintage:junit-vintage-engine:5.11.4")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")

    intellijPlatform {
        // Reproducible build targeting IntelliJ IDEA Community 2025.1.6 (`sinceBuild = "251"`).
        // Set DRIFT_LOCAL_IDE_PATH explicitly if you want to reuse a local 251 installation offline.
        val localIde = providers.environmentVariable("DRIFT_LOCAL_IDE_PATH").orNull
            ?: listOf(
                "C:/Program Files/JetBrains/IntelliJ IDEA Community Edition 2025.1.6"
            ).firstOrNull { file(it).isDirectory }

        if (localIde != null) {
            local(localIde)
        } else {
            intellijIdeaCommunity("2025.1.6")
        }

        bundledPlugin("com.intellij.modules.json")
        pluginVerifier()
        testFramework(TestFrameworkType.Platform)
    }
}

intellijPlatform {
    pluginConfiguration {
        id = "com.drift.esports.jetbrains"
        name = "d-Rift - Pro LoL Fearless Draft Coach & Linter"
        version = project.version.toString()
        description = """
            Native JetBrains IDE companion for d-Rift (Cloud9 x JetBrains Sky's The Limit Hackathon 2026).
            Full custom .drift DSL language support (Lexer, PSI Parser, Syntax Highlighter, Color Settings,
            Structure View, Offline Annotator, Gutter Markers, and 173-Champion Fearless Autocomplete) plus
            live Hard Fearless inspection on both *.drift and *.drift.json Bo5 Coach Packs directly inside
            PyCharm, IntelliJ IDEA, and WebStorm with Alt+Enter single/multi-slot safe champion pivot
            quick-fixes and the d-Rift Scout Tool Window (100% offline, $0 runtime).
        """.trimIndent()

        vendor {
            name = "d-Rift Esports"
            url = "https://github.com/m-tkaya/d-Rift"
        }

        ideaVersion {
            sinceBuild = "251"
        }
    }

    pluginVerification {
        ides {
            recommended()
        }
    }

    buildSearchableOptions = false
}

kotlin {
    jvmToolchain(21)
}

tasks {
    processResources {
        val publicData = rootProject.file("../web/public/data")
        val publicModel = publicData.resolve("draft_model.json")
        if (publicModel.isFile) {
            from(publicModel) {
                into("drift-data")
            }
        }
        val publicIndex = publicData.resolve("teams_index.json")
        if (publicIndex.isFile) {
            from(publicIndex) {
                into("drift-data")
            }
        }
        val publicTeams = publicData.resolve("teams")
        if (publicTeams.isDirectory) {
            from(publicTeams) {
                include("*.json")
                into("drift-data/teams")
            }
        }
        val publicNotice = publicData.resolve("NOTICE.md")
        if (publicNotice.isFile) {
            from(publicNotice) {
                into("drift-data")
            }
        }
    }
    test {
        useJUnitPlatform()
    }
}
