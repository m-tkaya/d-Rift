package com.drift.plugin.dsl

import com.intellij.icons.AllIcons
import com.intellij.ide.projectView.PresentationData
import com.intellij.ide.structureView.*
import com.intellij.ide.util.treeView.smartTree.TreeElement
import com.intellij.lang.PsiStructureViewFactory
import com.intellij.navigation.ItemPresentation
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.DumbAware
import com.intellij.psi.NavigatablePsiElement
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import java.util.Locale

/**
 * Native JetBrains Structure View (`Alt+7`) for `.drift` files:
 * renders Match Header -> Game 1..5 / Opp 1..5 -> Role: Champion navigable tree.
 */
class DriftStructureViewFactory : PsiStructureViewFactory, DumbAware {
    override fun getStructureViewBuilder(psiFile: PsiFile): StructureViewBuilder? {
        val driftFile = psiFile as? DriftFile ?: return null
        return object : TreeBasedStructureViewBuilder() {
            override fun createStructureViewModel(editor: Editor?): StructureViewModel =
                DriftStructureViewModel(editor, driftFile)
        }
    }
}

class DriftStructureViewModel(
    editor: Editor?,
    psiFile: DriftFile
) : StructureViewModelBase(psiFile, editor, DriftStructureViewElement(psiFile)),
    StructureViewModel.ElementInfoProvider {

    override fun isAlwaysShowsPlus(element: StructureViewTreeElement): Boolean = false

    override fun isAlwaysLeaf(element: StructureViewTreeElement): Boolean =
        element.value is DriftRolePick || element.value is DriftMatchHeader

    override fun getSuitableClasses(): Array<Class<*>> = arrayOf(
        DriftFile::class.java,
        DriftMatchHeader::class.java,
        DriftGameLine::class.java,
        DriftRolePick::class.java
    )
}

class DriftStructureViewElement(private val element: PsiElement) : StructureViewTreeElement {

    override fun getValue(): Any = element

    override fun navigate(requestFocus: Boolean) {
        (element as? NavigatablePsiElement)?.navigate(requestFocus)
    }

    override fun canNavigate(): Boolean = (element as? NavigatablePsiElement)?.canNavigate() == true
    override fun canNavigateToSource(): Boolean = (element as? NavigatablePsiElement)?.canNavigateToSource() == true

    override fun getPresentation(): ItemPresentation = when (element) {
        is DriftFile -> {
            val hdr = element.getMatchHeader()
            val label = if (hdr?.ourTeamName != null && hdr.oppTeamName != null) {
                "${hdr.ourTeamName} vs ${hdr.oppTeamName}"
            } else {
                element.name
            }
            PresentationData(label, "d-Rift Bo5 Series Plan", DriftIcons.FILE, null)
        }
        is DriftMatchHeader -> {
            val label = "${element.ourTeamName ?: "?"} vs ${element.oppTeamName ?: "?"}"
            PresentationData(label, "Matchup", AllIcons.Nodes.Module, null)
        }
        is DriftGameLine -> {
            val num = element.gameNumber?.toString() ?: "?"
            val side = if (element.isOpponent) "Opp Expected" else "Our Picks"
            val icon = if (element.isOpponent) AllIcons.Nodes.AbstractClass else AllIcons.Nodes.Class
            PresentationData("Game $num — $side", "${element.rolePicks.size} slots", icon, null)
        }
        is DriftRolePick -> {
            val role = (element.canonicalRole ?: element.rawRoleText ?: "?").uppercase(Locale.ROOT)
            val champ = element.championName ?: "(empty)"
            PresentationData("$role: $champ", null, AllIcons.Nodes.Field, null)
        }
        else -> PresentationData(element.text.take(40), null, null, null)
    }

    override fun getChildren(): Array<TreeElement> = when (element) {
        is DriftFile -> {
            val nodes = mutableListOf<TreeElement>()
            element.getMatchHeader()?.let { nodes.add(DriftStructureViewElement(it)) }
            for (gl in element.getGameLines()) {
                nodes.add(DriftStructureViewElement(gl))
            }
            nodes.toTypedArray()
        }
        is DriftGameLine -> element.rolePicks.map { DriftStructureViewElement(it) }.toTypedArray()
        else -> TreeElement.EMPTY_ARRAY
    }
}
