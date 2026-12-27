package com.drift.plugin.dsl

import com.intellij.lexer.Lexer
import com.intellij.openapi.editor.DefaultLanguageHighlighterColors
import com.intellij.openapi.editor.HighlighterColors
import com.intellij.openapi.editor.colors.TextAttributesKey
import com.intellij.openapi.editor.colors.TextAttributesKey.createTextAttributesKey
import com.intellij.openapi.fileTypes.SyntaxHighlighter
import com.intellij.openapi.fileTypes.SyntaxHighlighterBase
import com.intellij.openapi.fileTypes.SyntaxHighlighterFactory
import com.intellij.openapi.options.colors.AttributesDescriptor
import com.intellij.openapi.options.colors.ColorDescriptor
import com.intellij.openapi.options.colors.ColorSettingsPage
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.TokenType
import com.intellij.psi.tree.IElementType
import javax.swing.Icon

object DriftHighlighterKeys {
    @JvmField
    val COMMENT: TextAttributesKey =
        createTextAttributesKey("DRIFT_COMMENT", DefaultLanguageHighlighterColors.LINE_COMMENT)

    @JvmField
    val KEYWORD: TextAttributesKey =
        createTextAttributesKey("DRIFT_KEYWORD", DefaultLanguageHighlighterColors.KEYWORD)

    @JvmField
    val ROLE: TextAttributesKey =
        createTextAttributesKey("DRIFT_ROLE", DefaultLanguageHighlighterColors.METADATA)

    @JvmField
    val NUMBER: TextAttributesKey =
        createTextAttributesKey("DRIFT_NUMBER", DefaultLanguageHighlighterColors.NUMBER)

    @JvmField
    val PUNCTUATION: TextAttributesKey =
        createTextAttributesKey("DRIFT_PUNCTUATION", DefaultLanguageHighlighterColors.OPERATION_SIGN)

    @JvmField
    val TEAM_NAME: TextAttributesKey =
        createTextAttributesKey("DRIFT_TEAM_NAME", DefaultLanguageHighlighterColors.CLASS_NAME)

    @JvmField
    val CHAMPION_NAME: TextAttributesKey =
        createTextAttributesKey("DRIFT_CHAMPION_NAME", DefaultLanguageHighlighterColors.STRING)

    @JvmField
    val BAD_CHARACTER: TextAttributesKey =
        createTextAttributesKey("DRIFT_BAD_CHARACTER", HighlighterColors.BAD_CHARACTER)
}

class DriftSyntaxHighlighter : SyntaxHighlighterBase() {

    override fun getHighlightingLexer(): Lexer = DriftLexer()

    override fun getTokenHighlights(tokenType: IElementType?): Array<TextAttributesKey> = when (tokenType) {
        DriftTokenTypes.COMMENT -> arrayOf(DriftHighlighterKeys.COMMENT)
        DriftTokenTypes.MATCH_KEYWORD,
        DriftTokenTypes.VS_KEYWORD,
        DriftTokenTypes.GAME_KEYWORD,
        DriftTokenTypes.OPP_KEYWORD -> arrayOf(DriftHighlighterKeys.KEYWORD)
        DriftTokenTypes.ROLE_KEYWORD -> arrayOf(DriftHighlighterKeys.ROLE)
        DriftTokenTypes.NUMBER -> arrayOf(DriftHighlighterKeys.NUMBER)
        DriftTokenTypes.COLON,
        DriftTokenTypes.PIPE -> arrayOf(DriftHighlighterKeys.PUNCTUATION)
        DriftTokenTypes.TEAM_NAME -> arrayOf(DriftHighlighterKeys.TEAM_NAME)
        DriftTokenTypes.CHAMPION_NAME -> arrayOf(DriftHighlighterKeys.CHAMPION_NAME)
        TokenType.BAD_CHARACTER -> arrayOf(DriftHighlighterKeys.BAD_CHARACTER)
        else -> TextAttributesKey.EMPTY_ARRAY
    }
}

class DriftSyntaxHighlighterFactory : SyntaxHighlighterFactory() {
    override fun getSyntaxHighlighter(project: Project?, virtualFile: VirtualFile?): SyntaxHighlighter =
        DriftSyntaxHighlighter()
}

class DriftColorSettingsPage : ColorSettingsPage {

    private val descriptors = arrayOf(
        AttributesDescriptor("Comment", DriftHighlighterKeys.COMMENT),
        AttributesDescriptor("Keywords (match, vs, game, opp)", DriftHighlighterKeys.KEYWORD),
        AttributesDescriptor("Role Labels (top, jgl, mid, bot, sup)", DriftHighlighterKeys.ROLE),
        AttributesDescriptor("Game Number", DriftHighlighterKeys.NUMBER),
        AttributesDescriptor("Delimiters (: and |)", DriftHighlighterKeys.PUNCTUATION),
        AttributesDescriptor("Team Name", DriftHighlighterKeys.TEAM_NAME),
        AttributesDescriptor("Champion Name", DriftHighlighterKeys.CHAMPION_NAME),
        AttributesDescriptor("Bad Character", DriftHighlighterKeys.BAD_CHARACTER)
    )

    override fun getIcon(): Icon = DriftIcons.FILE
    override fun getHighlighter(): SyntaxHighlighter = DriftSyntaxHighlighter()

    override fun getDemoText(): String = """
        # d-Rift Bo5 Hard Fearless Series Plan
        match Cloud9 Kia vs LYON
        game 1: top K'Sante | jgl Sejuani | mid Orianna | bot Ezreal | sup Karma
        opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus
        game 2: top Gnar | jgl Wukong | mid Azir | bot Corki | sup Alistar
        opp  2: top Ambessa | jgl Xin Zhao | mid Taliyah | bot Kai'Sa | sup Rell
    """.trimIndent()

    override fun getAdditionalHighlightingTagToDescriptorMap(): Map<String, TextAttributesKey>? = null
    override fun getAttributeDescriptors(): Array<AttributesDescriptor> = descriptors
    override fun getColorDescriptors(): Array<ColorDescriptor> = ColorDescriptor.EMPTY_ARRAY
    override fun getDisplayName(): String = "d-Rift Series Plan (.drift)"
}
