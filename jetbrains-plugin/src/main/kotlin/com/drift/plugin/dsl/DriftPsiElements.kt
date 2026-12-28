package com.drift.plugin.dsl

import com.intellij.extapi.psi.ASTWrapperPsiElement
import com.intellij.extapi.psi.PsiFileBase
import com.intellij.lang.ASTNode
import com.intellij.openapi.fileTypes.FileType
import com.intellij.psi.FileViewProvider
import com.intellij.psi.PsiElement
import com.intellij.psi.util.PsiTreeUtil

/**
 * Root PSI file node for `.drift` Hard Fearless Bo5 series plans.
 */
class DriftFile(viewProvider: FileViewProvider) : PsiFileBase(viewProvider, DriftLanguage) {
    override fun getFileType(): FileType = DriftFileType
    override fun toString(): String = "d-Rift Series Plan File"

    fun getMatchHeader(): DriftMatchHeader? =
        PsiTreeUtil.getChildOfType(this, DriftMatchHeader::class.java)

    fun getGameLines(): List<DriftGameLine> =
        PsiTreeUtil.getChildrenOfTypeAsList(this, DriftGameLine::class.java)
}

/**
 * PSI node for `match <ourTeam> vs <oppTeam>`.
 */
class DriftMatchHeader(node: ASTNode) : ASTWrapperPsiElement(node) {
    val teamNameElements: List<PsiElement>
        get() = node.getChildren(null)
            .filter { it.elementType == DriftTokenTypes.TEAM_NAME }
            .map { it.psi }

    private val vsStartOffset: Int?
        get() = node.findChildByType(DriftTokenTypes.VS_KEYWORD)?.startOffset

    val ourTeamElement: PsiElement?
        get() {
            val vsOff = vsStartOffset
            return teamNameElements.firstOrNull { vsOff == null || it.textRange.startOffset < vsOff }
        }

    val oppTeamElement: PsiElement?
        get() {
            val vsOff = vsStartOffset ?: return null
            return teamNameElements.firstOrNull { it.textRange.startOffset > vsOff }
        }

    val ourTeamName: String?
        get() = ourTeamElement?.text?.trim()?.takeIf { it.isNotEmpty() }

    val oppTeamName: String?
        get() = oppTeamElement?.text?.trim()?.takeIf { it.isNotEmpty() }
}

/**
 * PSI node for `game <n>: top ... | jgl ...` or `opp <n>: top ... | jgl ...`.
 */
class DriftGameLine(node: ASTNode) : ASTWrapperPsiElement(node) {
    val isOpponent: Boolean
        get() = node.findChildByType(DriftTokenTypes.OPP_KEYWORD) != null

    val sideField: String
        get() = if (isOpponent) "oppExpected" else "ourPicks"

    val gameNumber: Int?
        get() = node.findChildByType(DriftTokenTypes.NUMBER)?.text?.trim()?.toIntOrNull()

    val rolePicks: List<DriftRolePick>
        get() = PsiTreeUtil.getChildrenOfTypeAsList(this, DriftRolePick::class.java)

    fun findRolePick(canonicalRole: String): DriftRolePick? =
        rolePicks.firstOrNull { it.canonicalRole == canonicalRole }
}

/**
 * PSI node for a single `<role> <champion>` slot inside a `DriftGameLine`.
 */
class DriftRolePick(node: ASTNode) : ASTWrapperPsiElement(node) {
    val roleElement: PsiElement?
        get() = node.findChildByType(DriftTokenTypes.ROLE_KEYWORD)?.psi

    val rawRoleText: String?
        get() = roleElement?.text?.trim()

    val canonicalRole: String?
        get() = rawRoleText?.let { DriftLexer.canonicalRole(it) }

    val championElement: PsiElement?
        get() = node.findChildByType(DriftTokenTypes.CHAMPION_NAME)?.psi

    val championName: String?
        get() = championElement?.text?.trim()?.takeIf { it.isNotEmpty() }

    val gameLine: DriftGameLine?
        get() = parent as? DriftGameLine
}
