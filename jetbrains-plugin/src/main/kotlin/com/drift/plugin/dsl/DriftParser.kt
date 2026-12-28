package com.drift.plugin.dsl

import com.intellij.lang.ASTNode
import com.intellij.lang.ParserDefinition
import com.intellij.lang.PsiBuilder
import com.intellij.lang.PsiParser
import com.intellij.lexer.Lexer
import com.intellij.openapi.project.Project
import com.intellij.psi.FileViewProvider
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiFile
import com.intellij.psi.tree.IElementType
import com.intellij.psi.tree.IFileElementType
import com.intellij.psi.tree.TokenSet

/**
 * Recursive-descent IntelliJ Platform `PsiParser` for the `.drift` Bo5 series DSL.
 * Produces real hierarchical PSI nodes: `DriftFile` -> `DriftMatchHeader`, `DriftGameLine` -> `DriftRolePick`.
 */
class DriftParser : PsiParser {

    override fun parse(root: IElementType, builder: PsiBuilder): ASTNode {
        val rootMarker = builder.mark()
        while (!builder.eof()) {
            when (builder.tokenType) {
                DriftTokenTypes.MATCH_KEYWORD -> parseMatchHeader(builder)
                DriftTokenTypes.GAME_KEYWORD, DriftTokenTypes.OPP_KEYWORD -> parseGameLine(builder)
                DriftTokenTypes.NEWLINE -> builder.advanceLexer()
                else -> {
                    val errMarker = builder.mark()
                    while (!builder.eof() && builder.tokenType != DriftTokenTypes.NEWLINE) {
                        builder.advanceLexer()
                    }
                    errMarker.error("Expected 'match <OurTeam> vs <OppTeam>', 'game <1-5>:', or 'opp <1-5>:'")
                }
            }
        }
        rootMarker.done(root)
        return builder.treeBuilt
    }

    private fun parseMatchHeader(builder: PsiBuilder) {
        val marker = builder.mark()
        builder.advanceLexer() // MATCH_KEYWORD
        if (builder.tokenType == DriftTokenTypes.TEAM_NAME) {
            builder.advanceLexer()
        } else {
            builder.error("Expected our team name after 'match'")
        }
        if (builder.tokenType == DriftTokenTypes.VS_KEYWORD) {
            builder.advanceLexer()
            if (builder.tokenType == DriftTokenTypes.TEAM_NAME) {
                builder.advanceLexer()
            } else {
                builder.error("Expected opponent team name after 'vs'")
            }
        } else {
            builder.error("Expected 'vs' separator in match header (e.g. match Cloud9 Kia vs LYON)")
        }
        // Consume any trailing unexpected tokens on the match header line before newline
        if (!builder.eof() && builder.tokenType != DriftTokenTypes.NEWLINE) {
            val extra = builder.mark()
            while (!builder.eof() && builder.tokenType != DriftTokenTypes.NEWLINE) {
                builder.advanceLexer()
            }
            extra.error("Unexpected trailing tokens in match header")
        }
        marker.done(DriftElementTypes.MATCH_HEADER)
    }

    private fun parseGameLine(builder: PsiBuilder) {
        val lineMarker = builder.mark()
        builder.advanceLexer() // GAME_KEYWORD or OPP_KEYWORD
        if (builder.tokenType == DriftTokenTypes.NUMBER) {
            builder.advanceLexer()
        } else {
            builder.error("Expected game number (1-5)")
        }
        if (builder.tokenType == DriftTokenTypes.COLON) {
            builder.advanceLexer()
        } else {
            builder.error("Expected ':' after game number")
        }
        while (!builder.eof() && builder.tokenType != DriftTokenTypes.NEWLINE) {
            when (builder.tokenType) {
                DriftTokenTypes.ROLE_KEYWORD -> parseRolePick(builder)
                DriftTokenTypes.PIPE -> builder.advanceLexer()
                else -> {
                    val bad = builder.mark()
                    builder.advanceLexer()
                    bad.error("Unknown role or unexpected token — use top, jgl/jg, mid, bot/adc, or sup")
                }
            }
        }
        lineMarker.done(DriftElementTypes.GAME_LINE)
    }

    private fun parseRolePick(builder: PsiBuilder) {
        val pickMarker = builder.mark()
        builder.advanceLexer() // ROLE_KEYWORD
        if (builder.tokenType == DriftTokenTypes.CHAMPION_NAME) {
            builder.advanceLexer()
        }
        pickMarker.done(DriftElementTypes.ROLE_PICK)
    }
}

class DriftParserDefinition : ParserDefinition {
    override fun createLexer(project: Project?): Lexer = DriftLexer()
    override fun createParser(project: Project?): PsiParser = DriftParser()
    override fun getFileNodeType(): IFileElementType = DriftElementTypes.FILE
    override fun getCommentTokens(): TokenSet = DriftTokenTypes.COMMENTS
    override fun getStringLiteralElements(): TokenSet = DriftTokenTypes.STRINGS

    override fun createElement(node: ASTNode): PsiElement = when (node.elementType) {
        DriftElementTypes.MATCH_HEADER -> DriftMatchHeader(node)
        DriftElementTypes.GAME_LINE -> DriftGameLine(node)
        DriftElementTypes.ROLE_PICK -> DriftRolePick(node)
        else -> throw AssertionError("Unexpected Drift AST element type: ${node.elementType}")
    }

    override fun createFile(viewProvider: FileViewProvider): PsiFile = DriftFile(viewProvider)
}
