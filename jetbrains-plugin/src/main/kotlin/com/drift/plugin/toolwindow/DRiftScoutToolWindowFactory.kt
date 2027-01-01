package com.drift.plugin.toolwindow

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.CoachPackAnalysisReport
import com.drift.plugin.model.DiagnosticSeverity
import com.intellij.ide.ui.LafManagerListener
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerEvent
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Computable
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.ColorUtil
import com.intellij.ui.JBColor
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.content.ContentFactory
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Color
import java.awt.Dimension
import java.awt.Font
import java.awt.Rectangle
import java.nio.file.Files
import kotlin.math.roundToInt
import java.nio.file.Path
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import javax.swing.*

/**
 * Right-side `d-Rift Scout` Tool Window for PyCharm, IntelliJ IDEA, and WebStorm.
 * Live-inspects the currently focused `*.drift.json` Coach Pack (or the repo's example Coach Pack)
 * directly from the open editor `Document` (no Ctrl+S needed after Alt+Enter quick-fixes)
 * and renders Matchup Intel, 2026 First Selection RoFS advice, Fearless Linter findings,
 * Per-Game Comp Profiles, and Opponent Role Pinch Cliffs using local official GRID bundles ($0 runtime).
 */
class DRiftScoutToolWindowFactory : ToolWindowFactory, DumbAware {

    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val panel = DRiftScoutPanel(project, toolWindow.disposable)
        val content = ContentFactory.getInstance().createContent(panel, "", false)
        toolWindow.contentManager.addContent(content)
    }

    override fun shouldBeAvailable(project: Project): Boolean = true
}

private class DRiftScoutPanel(
    private val project: Project,
    parentDisposable: Disposable
) : JPanel(BorderLayout()) {

    private val bodyPanel = JPanel().apply {
        layout = BoxLayout(this, BoxLayout.Y_AXIS)
        border = JBUI.Borders.empty(10, 12, 12, 12)
    }
    // Anchor BoxLayout content to NORTH and track viewport width so HTML JBLabels wrap cleanly
    // without horizontal scrolling at any Tool Window width!
    private val scrollWrapper = object : JPanel(BorderLayout()), Scrollable {
        init {
            add(bodyPanel, BorderLayout.NORTH)
        }
        override fun getPreferredScrollableViewportSize(): Dimension = preferredSize
        override fun getScrollableUnitIncrement(visibleRect: Rectangle, orientation: Int, direction: Int): Int = 16
        override fun getScrollableBlockIncrement(visibleRect: Rectangle, orientation: Int, direction: Int): Int = 64
        override fun getScrollableTracksViewportWidth(): Boolean = true
        override fun getScrollableTracksViewportHeight(): Boolean = false
    }
    private val statusLabel = JBLabel("Open any *.drift or *.drift.json Coach Pack to inspect live.").apply {
        font = font.deriveFont(Font.PLAIN, 11f)
        foreground = JBColor.GRAY
    }

    private val accentHeader = JBColor(Color(0x1D4ED8), Color(0x7DD3FC))
    private val refreshGeneration = AtomicInteger(0)
    private val errColor = JBColor(Color(0xDC2626), Color(0xF87171))
    private val warnColor = JBColor(Color(0xB45309), Color(0xFBBF24))
    private val okColor = JBColor(Color(0x059669), Color(0x34D399))
    private val fixColor = JBColor(Color(0x047857), Color(0x6EE7B7))
    private val crossColor = JBColor(Color(0x1D4ED8), Color(0x93C5FD))
    private val pkgColor = JBColor(Color(0x6D28D9), Color(0xC4B5FD))
    private val mutedColor = JBColor(Color(0x475569), Color(0x94A3B8))

    private fun htmlHex(color: JBColor): String = "#${ColorUtil.toHex(color)}"

    @Volatile
    private var lastTrackedFile: VirtualFile? = null

    @Volatile
    private var pendingRefreshFile: VirtualFile? = null

    @Volatile
    private var lastRenderedState: Triple<CoachPackAnalysisReport, String, Boolean>? = null

    // Coalesces rapid typing and multi-slot Alt+Enter PSI rewrites into one crisp EDT refresh
    private val refreshTimer = Timer(150) {
        if (!project.isDisposed) {
            refreshFromEditor(pendingRefreshFile)
        }
    }.apply {
        isRepeats = false
    }

    init {
        val header = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(8, 12, 6, 12)
            val title = JBLabel("d-Rift Scout — Hard Fearless IDE Companion").apply {
                font = font.deriveFont(Font.BOLD, 12.5f)
            }
            val refreshBtn = JButton("Refresh").apply {
                addActionListener { refreshFromEditor(null) }
            }
            add(title, BorderLayout.WEST)
            add(refreshBtn, BorderLayout.EAST)
        }

        val footer = JPanel(BorderLayout()).apply {
            border = JBUI.Borders.empty(6, 12)
            add(statusLabel, BorderLayout.WEST)
        }

        add(header, BorderLayout.NORTH)
        add(
            JBScrollPane(scrollWrapper).apply {
                border = JBUI.Borders.empty()
                verticalScrollBar.unitIncrement = 16
            },
            BorderLayout.CENTER
        )
        add(footer, BorderLayout.SOUTH)

        Disposer.register(parentDisposable) {
            refreshTimer.stop()
        }

        project.messageBus.connect(parentDisposable).subscribe(
            FileEditorManagerListener.FILE_EDITOR_MANAGER,
            object : FileEditorManagerListener {
                override fun selectionChanged(event: FileEditorManagerEvent) {
                    refreshFromEditor(event.newFile)
                }
            }
        )

        ApplicationManager.getApplication().messageBus.connect(parentDisposable).subscribe(
            LafManagerListener.TOPIC,
            LafManagerListener {
                val cached = lastRenderedState ?: return@LafManagerListener
                ApplicationManager.getApplication().invokeLater({
                    if (project.isDisposed) return@invokeLater
                    bodyPanel.removeAll()
                    renderReport(cached.first, cached.second, cached.third)
                    bodyPanel.revalidate()
                    bodyPanel.repaint()
                }, project.disposed)
            }
        )

        EditorFactory.getInstance().eventMulticaster.addDocumentListener(
            object : DocumentListener {
                override fun documentChanged(event: DocumentEvent) {
                    if (project.isDisposed) return
                    val vf = FileDocumentManager.getInstance().getFile(event.document) ?: return
                    if (!DRiftCoachPackAnalyzer.isCoachPackFileName(vf.name) &&
                        !DRiftCoachPackAnalyzer.isDriftDslFileName(vf.name) &&
                        vf != lastTrackedFile
                    ) return
                    val isOpenInThisProject =
                        vf == lastTrackedFile || FileEditorManager.getInstance(project).openFiles.contains(vf)
                    if (!isOpenInThisProject) return
                    scheduleRefresh(vf)
                }
            },
            parentDisposable
        )

        refreshFromEditor(null)
    }

    private fun scheduleRefresh(vf: VirtualFile) {
        pendingRefreshFile = vf
        ApplicationManager.getApplication().invokeLater({
            if (!project.isDisposed) {
                refreshTimer.restart()
            }
        }, project.disposed)
    }

    private fun readCachedDocumentText(vf: VirtualFile): String? {
        return runCatching {
            ApplicationManager.getApplication().runReadAction(
                Computable<String?> {
                    FileDocumentManager.getInstance().getCachedDocument(vf)?.text
                }
            )
        }.getOrNull()
    }

    /**
     * EDT-safe fast check: NEVER calls `getDocument(vf)?.text` (which loads and copies multi-MB JSONs
     * like `package-lock.json` on the UI thread). Only inspects filename or a 512-char cached header peek!
     */
    private fun isCandidateCoachPackFile(vf: VirtualFile): Boolean {
        if (DRiftCoachPackAnalyzer.isCoachPackFileName(vf.name)) return true
        if (DRiftCoachPackAnalyzer.isDriftDslFileName(vf.name)) return true
        if (!vf.name.endsWith(".json", ignoreCase = true)) return false
        if (vf.length > 512_000L) return false
        val cachedChars = runCatching {
            ApplicationManager.getApplication().runReadAction(
                Computable<CharSequence?> {
                    FileDocumentManager.getInstance().getCachedDocument(vf)?.immutableCharSequence
                }
            )
        }.getOrNull() ?: return true // Uncached small .json: sniff safely off-EDT in pooled thread
        return cachedChars.contains("\"d_rift_coach_pack_v1\"") || cachedChars.contains("\"draftedge_coach_pack_v1\"")
    }

    private fun refreshFromEditor(explicitFile: VirtualFile?) {
        val activeFile = explicitFile ?: FileEditorManager.getInstance(project).selectedFiles.firstOrNull()
        val projectRoot = project.basePath?.let { runCatching { Path.of(it) }.getOrNull() }
        val candidateFile = activeFile?.takeIf { isCandidateCoachPackFile(it) }
        val candidateCachedText = candidateFile?.takeIf {
            DRiftCoachPackAnalyzer.isCoachPackFileName(it.name) || DRiftCoachPackAnalyzer.isDriftDslFileName(it.name)
        }?.let { readCachedDocumentText(it) }
        val candidatePath = candidateFile
            ?.takeIf { it.isInLocalFileSystem }
            ?.let { runCatching { it.toNioPath() }.getOrNull() }
        val candidateName = candidateFile?.name

        val myGen = refreshGeneration.incrementAndGet()
        statusLabel.text = if (candidateName != null) "Analyzing $candidateName..." else "Locating Coach Pack..."

        // Move ALL filesystem checks, VFS lookups, non-.drift.json sniffing & model analysis strictly off EDT!
        ApplicationManager.getApplication().executeOnPooledThread {
            var resolvedPath: Path? = candidatePath
            var resolvedName: String? = candidateName
            var effectiveContent: String? = candidateCachedText
            var isDslFile = candidateName != null && DRiftCoachPackAnalyzer.isDriftDslFileName(candidateName)
            var activeIsPack = false
            var fallbackVf: VirtualFile? = null

            if (candidateFile != null) {
                val rawText = effectiveContent
                    ?: readCachedDocumentText(candidateFile)
                    ?: candidatePath?.let { runCatching { Files.readString(it) }.getOrNull() }
                if (rawText != null && (isDslFile || DRiftCoachPackAnalyzer.isCoachPackFileName(candidateFile.name) || DRiftCoachPackAnalyzer.looksLikeCoachPackJson(rawText))) {
                    activeIsPack = true
                    effectiveContent = rawText
                } else {
                    resolvedPath = null
                    resolvedName = null
                    effectiveContent = null
                    isDslFile = false
                }
            }
            if (!activeIsPack && projectRoot != null) {
                val fallbackCandidates = listOf(
                    projectRoot.resolve("examples/c9-vs-lyon-bo5.drift.json") to false,
                    projectRoot.resolve("examples/c9-vs-lyon-bo5.drift") to true
                )
                val found = fallbackCandidates.firstOrNull { Files.isRegularFile(it.first) }
                if (found != null) {
                    val examplePath = found.first
                    isDslFile = found.second
                    resolvedPath = examplePath
                    resolvedName = examplePath.fileName.toString()
                    fallbackVf = runCatching { LocalFileSystem.getInstance().findFileByNioFile(examplePath) }.getOrNull()
                    effectiveContent = fallbackVf?.let { readCachedDocumentText(it) }
                        ?: runCatching { Files.readString(examplePath) }.getOrNull()
                }
            }

            if (effectiveContent == null || resolvedName == null) {
                ApplicationManager.getApplication().invokeLater({
                    if (project.isDisposed || refreshGeneration.get() != myGen) return@invokeLater
                    lastTrackedFile = null
                    lastRenderedState = null
                    bodyPanel.removeAll()
                    bodyPanel.add(JBLabel("No *.drift or *.drift.json Coach Pack open in editor."))
                    statusLabel.text = "Export from d-Rift web studio or open examples/c9-vs-lyon-bo5.drift"
                    bodyPanel.revalidate()
                    bodyPanel.repaint()
                }, project.disposed)
                return@executeOnPooledThread
            }

            val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(resolvedPath?.parent ?: projectRoot)
            val report = if (isDslFile) {
                DRiftCoachPackAnalyzer.analyzeDriftDsl(effectiveContent, dataDir)
            } else {
                DRiftCoachPackAnalyzer.analyze(effectiveContent, dataDir)
            }
            val finalName = resolvedName
            val trackedVf = if (activeIsPack) candidateFile else fallbackVf
            ApplicationManager.getApplication().invokeLater({
                if (project.isDisposed || refreshGeneration.get() != myGen) return@invokeLater
                if (trackedVf != null) {
                    lastTrackedFile = trackedVf
                }
                bodyPanel.removeAll()
                if (report == null) {
                    lastRenderedState = null
                    bodyPanel.add(JBLabel("Could not parse $finalName as d-Rift Coach Pack or .drift DSL."))
                    statusLabel.text = "Invalid d-Rift schema"
                } else {
                    lastRenderedState = Triple(report, finalName, dataDir != null)
                    renderReport(report, finalName, dataDir != null)
                }
                bodyPanel.revalidate()
                bodyPanel.repaint()
            }, project.disposed)
        }
    }

    private fun renderReport(report: CoachPackAnalysisReport, fileName: String, hasLocalData: Boolean) {
        val pack = report.pack
        addSectionTitle("${pack.ourTeamName} vs ${pack.oppTeamName}")
        val ourElo = report.ourTeam?.elo?.roundToInt()?.toString() ?: "—"
        val oppElo = report.oppTeam?.elo?.roundToInt()?.toString() ?: "—"
        val oppCoach = report.oppTeam?.headCoach ?: "Coaching Staff"
        addLine("Elo: $ourElo vs $oppElo  ·  Opp Coach: $oppCoach")
        val eras = listOfNotNull(
            report.ourTeam?.let { "${it.teamName} ${it.rosterEra}" },
            report.oppTeam?.let { "${it.teamName} ${it.rosterEra}" }
        )
        if (eras.isNotEmpty()) addLine("Rosters: ${eras.joinToString("  ·  ")}")
        addLine("Budgeted Unique Champions: ${report.uniqueChampionsBudgeted} / 50  ·  Linter: ${report.errorCount} Err / ${report.warningCount} Warn")

        addSpacer(8)
        addSectionTitle("2026 First Selection (RoFS)")
        addWrappedHtml(escapeHtml(report.firstSelectionCall))

        addSpacer(8)
        addSectionTitle("Hard Fearless Diagnostics (${report.diagnostics.size})")
        if (report.diagnostics.isEmpty()) {
            addColoredLine("PASS — 0 Fearless conflicts or ban-risk warnings.", okColor)
        } else {
            val errHex = htmlHex(errColor)
            val warnHex = htmlHex(warnColor)
            val fixHex = htmlHex(fixColor)
            val crossHex = htmlHex(crossColor)
            for (d in report.diagnostics.take(8)) {
                val isErr = d.severity == DiagnosticSeverity.ERROR
                val hex = if (isErr) errHex else warnHex
                val tag = if (isErr) "[ERR]" else "[WARN]"
                val fixHint = d.suggestedSwaps.firstOrNull()?.let {
                    "<br/><span style='color:$fixHex'>&#8594; Alt+Enter #1: <b>${escapeHtml(it.champion)}</b> (${escapeHtml(it.reason)})</span>"
                }.orEmpty()
                val crossHint = d.suggestedSwaps.firstOrNull { it.targetRole != null }?.let {
                    "<br/><span style='color:$crossHex'>&#8594; Cross-Lane Alt+Enter: <b>${it.targetRole!!.uppercase(Locale.ROOT)} → ${escapeHtml(it.champion)}</b> (${escapeHtml(it.reason)})</span>"
                }.orEmpty()
                val html = "<span style='color:$hex'><b>$tag Game ${d.gameNumber} ${d.role.uppercase(Locale.ROOT)} (${escapeHtml(d.champion)})</b></span>: " +
                    escapeHtml(d.message) + fixHint + crossHint
                addWrappedHtml(html)
            }
            if (report.diagnostics.size > 8) {
                addColoredLine("+${report.diagnostics.size - 8} more diagnostics highlighted in editor", mutedColor)
            }
        }

        if (report.crossRoleHints.isNotEmpty()) {
            addSpacer(8)
            addSectionTitle("Cross-Role Comp Blueprints")
            val accentHex = htmlHex(accentHeader)
            for (h in report.crossRoleHints.take(5)) {
                addWrappedHtml(
                    "<span style='color:$accentHex'><b>Game ${h.gameNumber} · ${escapeHtml(h.trigger)}</b></span>: ${escapeHtml(h.suggestion)}"
                )
            }
            if (report.crossRoleHints.size > 5) {
                addColoredLine("+${report.crossRoleHints.size - 5} more hints in editor", mutedColor)
            }
        }

        if (report.coordinatedPackages.isNotEmpty()) {
            addSpacer(8)
            addSectionTitle("Coordinated Multi-Lane Packages (2–4 Slots)")
            val pkgHex = htmlHex(pkgColor)
            val mutedHex = htmlHex(mutedColor)
            for (p in report.coordinatedPackages.take(4)) {
                val arrowList = p.changes.entries.joinToString(" · ") { (r, ch) -> "${r.uppercase(Locale.ROOT)}→$ch" }
                addWrappedHtml(
                    "<span style='color:$pkgHex'><b>Game ${p.gameNumber} (${p.slotCount}-Slot)</b></span>: " +
                        "<b>${escapeHtml(arrowList)}</b><br/><span style='color:$mutedHex'>${escapeHtml(p.rationale)}</span>"
                )
            }
            if (report.coordinatedPackages.size > 4) {
                addColoredLine("+${report.coordinatedPackages.size - 4} more packages in editor", mutedColor)
            }
        }

        if (report.compProfiles.isNotEmpty()) {
            addSpacer(8)
            addSectionTitle("Per-Game Comp Profile (AD/AP · Fr · Eng · Peel · Rng · Scl)")
            for (cp in report.compProfiles) {
                val adStr = fmtHalf(cp.adCount)
                val apStr = fmtHalf(cp.apCount)
                addLine(
                    "Game ${cp.gameNumber}: ${adStr}AD/${apStr}AP · Fr ${cp.frontline} · Eng ${cp.engage} · " +
                        "Peel ${cp.peel} · Rng ${cp.rangePoke} · Scl ${cp.scaling} (${cp.dominantArchetype})"
                )
            }
        }

        if (report.oppRolePinch.isNotEmpty()) {
            addSpacer(8)
            addSectionTitle("Opponent Role Pinch Cliff (${pack.oppTeamName})")
            for (row in report.oppRolePinch) {
                addLine(
                    "${row.role.uppercase(Locale.ROOT)} · ${row.playerName}: ${row.totalComfort} proven → " +
                        "${row.remainingAfterG3} left after Game 3 (${row.remainingAfterG4} after Game 4)"
                )
            }
        }

        statusLabel.text = if (hasLocalData) {
            "Loaded $fileName · Workspace GRID aggregates synced (15-param engine)"
        } else if (report.ourTeam != null || report.oppTeam != null) {
            "Loaded $fileName · Bundled offline GRID data (44 teams · 173 champs)"
        } else {
            "Loaded $fileName · Bundled 173-champ GRID model active"
        }
    }

    private fun fmtHalf(v: Double): String =
        if (v % 1.0 == 0.0) v.toInt().toString() else String.format(Locale.ROOT, "%.1f", v)

    private fun escapeHtml(s: String): String = s
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")

    private fun addSectionTitle(text: String) {
        val lbl = JBLabel(text).apply {
            font = font.deriveFont(Font.BOLD, 12f)
            foreground = accentHeader
            alignmentX = LEFT_ALIGNMENT
            border = JBUI.Borders.emptyBottom(3)
        }
        bodyPanel.add(lbl)
    }

    private fun addLine(text: String) {
        val lbl = JBLabel(text).apply {
            font = font.deriveFont(Font.PLAIN, 11.5f)
            alignmentX = LEFT_ALIGNMENT
            border = JBUI.Borders.emptyBottom(2)
        }
        bodyPanel.add(lbl)
    }

    private fun addColoredLine(text: String, color: Color) {
        val lbl = JBLabel(text).apply {
            font = font.deriveFont(Font.BOLD, 11.5f)
            foreground = color
            alignmentX = LEFT_ALIGNMENT
            border = JBUI.Borders.emptyBottom(2)
        }
        bodyPanel.add(lbl)
    }

    private fun addWrappedHtml(innerHtml: String) {
        val lbl = JBLabel("<html><body>$innerHtml</body></html>").apply {
            font = font.deriveFont(Font.PLAIN, 11.5f)
            alignmentX = LEFT_ALIGNMENT
            border = JBUI.Borders.emptyBottom(4)
        }
        bodyPanel.add(lbl)
    }

    private fun addSpacer(px: Int) {
        bodyPanel.add(Box.createVerticalStrut(px))
    }
}
