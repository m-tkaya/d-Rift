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
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")

    intellijPlatform {
        val localIde = providers.environmentVariable("DRIFT_LOCAL_IDE_PATH").orNull
            ?: listOf(
                "C:/Program Files/JetBrains/IntelliJ IDEA Community Edition 2025.1.6",
                "C:/Program Files/JetBrains/PyCharm 2026.3.2"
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
            Inspects exported *.drift.json Bo5 Hard Fearless Coach Packs directly inside PyCharm, IntelliJ IDEA,
            and WebStorm with live Hard Fearless conflict errors, opponent Phase-1 ban risk warnings, off-role
            checks, Alt+Enter safe champion pivot quick-fixes, and the d-Rift Scout Tool Window.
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
    test {
        useJUnitPlatform()
    }
}
