package com.drift.plugin.toolwindow

import com.drift.plugin.engine.DRiftCoachPackAnalyzer
import com.drift.plugin.model.CoachPackAnalysisReport
import com.drift.plugin.model.DiagnosticSeverity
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
import com.intellij.ui.JBColor
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.content.ContentFactory
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Color
import java.awt.Font
import java.nio.file.Files
import java.nio.file.Path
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
    // Anchor BoxLayout content to NORTH so rows stay tightly packed with zero stretched gaps
    private val scrollWrapper = JPanel(BorderLayout()).apply {
        add(bodyPanel, BorderLayout.NORTH)
    }
    private val statusLabel = JBLabel("Open any *.drift.json Coach Pack to inspect live.").apply {
        font = font.deriveFont(Font.PLAIN, 11f)
        foreground = JBColor.GRAY
    }

    private val accentHeader = JBColor(Color(0x1D4ED8), Color(0x7DD3FC))
    private val refreshGeneration = AtomicInteger(0)
    private val errColor = JBColor(Color(0xDC2626), Color(0xF87171))
    private val warnColor = JBColor(Color(0xB45309), Color(0xFBBF24))
    private val okColor = JBColor(Color(0x059669), Color(0x34D399))

    @Volatile
    private var lastTrackedFile: VirtualFile? = null

    @Volatile
    private var pendingRefreshFile: VirtualFile? = null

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

        EditorFactory.getInstance().eventMulticaster.addDocumentListener(
            object : DocumentListener {
                override fun documentChanged(event: DocumentEvent) {
                    if (project.isDisposed) return
                    val vf = FileDocumentManager.getInstance().getFile(event.document) ?: return
                    if (DRiftCoachPackAnalyzer.isCoachPackFileName(vf.name) || vf == lastTrackedFile) {
                        scheduleRefresh(vf)
                    }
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

    private fun readLiveDocumentText(vf: VirtualFile): String? {
        return runCatching {
            ApplicationManager.getApplication().runReadAction(
                Computable<String?> {
                    FileDocumentManager.getInstance().getDocument(vf)?.text
                }
            )
        }.getOrNull()
    }

    private fun isCoachPackVirtualFile(vf: VirtualFile): Boolean {
        if (DRiftCoachPackAnalyzer.isCoachPackFileName(vf.name)) return true
        if (!vf.name.endsWith(".json", ignoreCase = true)) return false
        val text = readLiveDocumentText(vf) ?: return false
        return DRiftCoachPackAnalyzer.looksLikeCoachPackJson(text)
    }

    private fun refreshFromEditor(explicitFile: VirtualFile?) {
        val activeFile = explicitFile ?: FileEditorManager.getInstance(project).selectedFiles.firstOrNull()
        val projectRoot = project.basePath?.let { Path.of(it) }

        val targetVf: VirtualFile?
        val targetPath: Path?
        when {
            activeFile != null && isCoachPackVirtualFile(activeFile) -> {
                targetVf = activeFile
                targetPath = Path.of(activeFile.path)
            }
            projectRoot != null && Files.isRegularFile(projectRoot.resolve("examples/c9-vs-lyon-bo5.drift.json")) -> {
                val examplePath = projectRoot.resolve("examples/c9-vs-lyon-bo5.drift.json")
                targetPath = examplePath
                targetVf = LocalFileSystem.getInstance().findFileByNioFile(examplePath)
            }
            else -> {
                targetVf = null
                targetPath = null
            }
        }
        lastTrackedFile = targetVf

        bodyPanel.removeAll()

        if (targetPath == null || (targetVf == null && !Files.isRegularFile(targetPath))) {
            bodyPanel.add(JBLabel("No *.drift.json Coach Pack open in editor."))
            statusLabel.text = "Export a Coach Pack from d-Rift web studio or open examples/c9-vs-lyon-bo5.drift.json"
            bodyPanel.revalidate()
            bodyPanel.repaint()
            return
        }

        // Read live in-memory editor Document on EDT, then run JSON parsing & model analysis off-EDT
        val jsonText = targetVf?.let { readLiveDocumentText(it) }
        val fileName = targetPath.fileName.toString()
        val myGen = refreshGeneration.incrementAndGet()
        statusLabel.text = "Analyzing $fileName..."

        ApplicationManager.getApplication().executeOnPooledThread {
            val effectiveJson = jsonText ?: runCatching { Files.readString(targetPath) }.getOrNull()
            val dataDir = DRiftCoachPackAnalyzer.findPublicDataDir(targetPath.parent ?: projectRoot)
            val report = effectiveJson?.let { DRiftCoachPackAnalyzer.analyze(it, dataDir) }
            ApplicationManager.getApplication().invokeLater({
                if (project.isDisposed || refreshGeneration.get() != myGen) return@invokeLater
                bodyPanel.removeAll()
                if (report == null) {
                    bodyPanel.add(JBLabel("Could not parse $fileName as d_rift_coach_pack_v1."))
                    statusLabel.text = "Invalid Coach Pack schema"
                } else {
                    renderReport(report, fileName, dataDir != null)
                }
                bodyPanel.revalidate()
                bodyPanel.repaint()
            }, project.disposed)
        }
    }

    private fun renderReport(report: CoachPackAnalysisReport, fileName: String, hasLocalData: Boolean) {
        val pack = report.pack
        addSectionTitle("${pack.ourTeamName} vs ${pack.oppTeamName}")
        val ourElo = report.ourTeam?.elo?.toInt()?.toString() ?: "—"
        val oppElo = report.oppTeam?.elo?.toInt()?.toString() ?: "—"
        val oppCoach = report.oppTeam?.headCoach ?: "Coaching Staff"
        addLine("Elo: $ourElo vs $oppElo  ·  Opp Coach: $oppCoach")
        addLine("Budgeted Unique Champions: ${report.uniqueChampionsBudgeted} / 50  ·  Linter: ${report.errorCount} Err / ${report.warningCount} Warn")

        addSpacer(8)
        addSectionTitle("2026 First Selection (RoFS)")
        addWrappedHtml(escapeHtml(report.firstSelectionCall))

        addSpacer(8)
        addSectionTitle("Hard Fearless Diagnostics (${report.diagnostics.size})")
        if (report.diagnostics.isEmpty()) {
            addColoredLine("PASS — 0 Fearless conflicts or ban-risk warnings.", okColor)
        } else {
            for (d in report.diagnostics.take(8)) {
                val isErr = d.severity == DiagnosticSeverity.ERROR
                val hex = if (isErr) "#F87171" else "#FBBF24"
                val tag = if (isErr) "[ERR]" else "[WARN]"
                val fixHint = d.suggestedSwaps.firstOrNull()?.let {
                    "<br/><span style='color:#6EE7B7'>&#8594; Alt+Enter #1: <b>${escapeHtml(it.champion)}</b> (${escapeHtml(it.reason)})</span>"
                }.orEmpty()
                val crossHint = d.suggestedSwaps.firstOrNull { it.targetRole != null }?.let {
                    "<br/><span style='color:#93C5FD'>&#8594; Cross-Lane Alt+Enter: <b>${it.targetRole!!.uppercase()} → ${escapeHtml(it.champion)}</b> (${escapeHtml(it.reason)})</span>"
                }.orEmpty()
                val html = "<span style='color:$hex'><b>$tag Game ${d.gameNumber} ${d.role.uppercase()} (${escapeHtml(d.champion)})</b></span>: " +
                    escapeHtml(d.message) + fixHint + crossHint
                addWrappedHtml(html)
            }
        }

        if (report.crossRoleHints.isNotEmpty()) {
            addSpacer(8)
            addSectionTitle("Cross-Role Comp Blueprints")
            for (h in report.crossRoleHints.take(5)) {
                addWrappedHtml(
                    "<span style='color:#7DD3FC'><b>Game ${h.gameNumber} · ${escapeHtml(h.trigger)}</b></span>: ${escapeHtml(h.suggestion)}"
                )
            }
        }

        if (report.coordinatedPackages.isNotEmpty()) {
            addSpacer(8)
            addSectionTitle("Coordinated Multi-Lane Packages (2–4 Slots)")
            for (p in report.coordinatedPackages.take(4)) {
                val arrowList = p.changes.entries.joinToString(" · ") { (r, ch) -> "${r.uppercase()}→$ch" }
                addWrappedHtml(
                    "<span style='color:#C4B5FD'><b>Game ${p.gameNumber} (${p.slotCount}-Slot)</b></span>: " +
                        "<b>${escapeHtml(arrowList)}</b><br/><span style='color:#94A3B8'>${escapeHtml(p.rationale)}</span>"
                )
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
                    "${row.role.uppercase()} · ${row.playerName}: ${row.totalComfort} proven → " +
                        "${row.remainingAfterG3} left after Game 3 (${row.remainingAfterG4} after Game 4)"
                )
            }
        }

        statusLabel.text = if (hasLocalData) {
            "Loaded $fileName · GRID aggregates synced (15-param engine)"
        } else {
            "Loaded $fileName (open inside d-Rift repo for full GRID data)"
        }
    }

    private fun fmtHalf(v: Double): String =
        if (v % 1.0 == 0.0) v.toInt().toString() else String.format("%.1f", v)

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
        val lbl = JBLabel("<html><body style='width:270px'>$innerHtml</body></html>").apply {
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
