package com.drift.plugin.dsl

import com.intellij.psi.tree.IElementType
import com.intellij.psi.tree.IFileElementType
import com.intellij.psi.tree.TokenSet

class DriftTokenType(debugName: String) : IElementType(debugName, DriftLanguage) {
    override fun toString(): String = "DriftTokenType.${super.toString()}"
}

class DriftElementType(debugName: String) : IElementType(debugName, DriftLanguage)

object DriftTokenTypes {
    @JvmField val COMMENT: IElementType = DriftTokenType("COMMENT")
    @JvmField val MATCH_KEYWORD: IElementType = DriftTokenType("MATCH_KEYWORD")
    @JvmField val VS_KEYWORD: IElementType = DriftTokenType("VS_KEYWORD")
    @JvmField val GAME_KEYWORD: IElementType = DriftTokenType("GAME_KEYWORD")
    @JvmField val OPP_KEYWORD: IElementType = DriftTokenType("OPP_KEYWORD")
    @JvmField val ROLE_KEYWORD: IElementType = DriftTokenType("ROLE_KEYWORD")
    @JvmField val NUMBER: IElementType = DriftTokenType("NUMBER")
    @JvmField val COLON: IElementType = DriftTokenType("COLON")
    @JvmField val PIPE: IElementType = DriftTokenType("PIPE")
    @JvmField val TEAM_NAME: IElementType = DriftTokenType("TEAM_NAME")
    @JvmField val CHAMPION_NAME: IElementType = DriftTokenType("CHAMPION_NAME")
    @JvmField val NEWLINE: IElementType = DriftTokenType("NEWLINE")

    @JvmField val COMMENTS: TokenSet = TokenSet.create(COMMENT)
    @JvmField val STRINGS: TokenSet = TokenSet.create(CHAMPION_NAME, TEAM_NAME)
}

object DriftElementTypes {
    @JvmField val FILE: IFileElementType = IFileElementType(DriftLanguage)
    @JvmField val MATCH_HEADER: IElementType = DriftElementType("MATCH_HEADER")
    @JvmField val GAME_LINE: IElementType = DriftElementType("GAME_LINE")
    @JvmField val ROLE_PICK: IElementType = DriftElementType("ROLE_PICK")
}
