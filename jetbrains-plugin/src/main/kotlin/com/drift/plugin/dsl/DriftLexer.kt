package com.drift.plugin.dsl

import com.intellij.lexer.LexerBase
import com.intellij.psi.TokenType
import com.intellij.psi.tree.IElementType
import java.util.Locale

/**
 * Stateful IntelliJ Platform Lexer for the `.drift` Hard Fearless Bo5 DSL.
 * Handles multi-word team names (`Cloud9 Kia`, `Gen.G Esports`, `100 Thieves`) and
 * multi-word / punctuation champion names (`K'Sante`, `Jarvan IV`, `Lee Sin`, `Nunu & Willump`,
 * `Dr. Mundo`, `Renata Glasc`, `Kai'Sa`, `Rek'Sai`) without regex shortcuts.
 */
class DriftLexer : LexerBase() {

    companion object {
        const val STATE_LINE_START = 0
        const val STATE_MATCH_OUR = 1
        const val STATE_MATCH_OPP = 2
        const val STATE_GAME_NUM = 3
        const val STATE_ROLE_EXPECT = 4
        const val STATE_CHAMP_EXPECT = 5
        const val STATE_LINE_ERROR = 6

        private val ROLE_ALIASES: Set<String> = setOf(
            "top", "jg", "jng", "jgl", "jungle", "mid", "middle", "bot", "adc", "sup", "support"
        )

        fun canonicalRole(raw: String): String? = when (raw.trim().lowercase(Locale.ROOT)) {
            "top" -> "top"
            "jg", "jng", "jgl", "jungle" -> "jungle"
            "mid", "middle" -> "mid"
            "bot", "adc" -> "bot"
            "sup", "support" -> "support"
            else -> null
        }
    }

    private var buffer: CharSequence = ""
    private var endOffset: Int = 0
    private var tokenStart: Int = 0
    private var tokenEnd: Int = 0
    private var tokenType: IElementType? = null
    private var state: Int = STATE_LINE_START

    override fun start(buffer: CharSequence, startOffset: Int, endOffset: Int, initialState: Int) {
        this.buffer = buffer
        this.endOffset = endOffset
        this.tokenStart = startOffset
        this.tokenEnd = startOffset
        this.state = initialState
        this.tokenType = null
        advance()
    }

    override fun getState(): Int = state
    override fun getTokenType(): IElementType? = tokenType
    override fun getTokenStart(): Int = tokenStart
    override fun getTokenEnd(): Int = tokenEnd
    override fun getBufferSequence(): CharSequence = buffer
    override fun getBufferEnd(): Int = endOffset

    private fun isHorizWs(c: Char): Boolean = c == ' ' || c == '\t'
    private fun isNewline(c: Char): Boolean = c == '\n' || c == '\r'

    private fun isWordBoundaryAt(idx: Int): Boolean {
        if (idx >= endOffset) return true
        val c = buffer[idx]
        return isHorizWs(c) || isNewline(c) || c == ':' || c == '|' || c == '#'
    }

    private fun matchesWordIgnoreCase(pos: Int, word: String): Boolean {
        if (pos + word.length > endOffset) return false
        for (i in word.indices) {
            if (buffer[pos + i].lowercaseChar() != word[i].lowercaseChar()) return false
        }
        return isWordBoundaryAt(pos + word.length)
    }

    /** Returns start index of the standalone `vs` separator ahead on the same line, or -1 if absent. */
    private fun findVsAheadOnLine(from: Int): Int {
        var i = from
        while (i < endOffset && !isNewline(buffer[i]) && buffer[i] != '#') {
            if (i > from && isHorizWs(buffer[i - 1]) && matchesWordIgnoreCase(i, "vs")) {
                return i
            }
            i++
        }
        return -1
    }

    override fun advance() {
        tokenStart = tokenEnd
        if (tokenStart >= endOffset) {
            tokenType = null
            return
        }

        val ch = buffer[tokenStart]

        // 1. Line breaks always reset line context
        if (isNewline(ch)) {
            var pos = tokenStart
            if (ch == '\r' && pos + 1 < endOffset && buffer[pos + 1] == '\n') pos += 2 else pos += 1
            tokenEnd = pos
            tokenType = DriftTokenTypes.NEWLINE
            state = STATE_LINE_START
            return
        }

        // 2. Horizontal whitespace
        if (isHorizWs(ch)) {
            var pos = tokenStart + 1
            while (pos < endOffset && isHorizWs(buffer[pos])) pos++
            tokenEnd = pos
            tokenType = TokenType.WHITE_SPACE
            return
        }

        // 3. Comments (# ...) run to end of line
        if (ch == '#') {
            var pos = tokenStart + 1
            while (pos < endOffset && !isNewline(buffer[pos])) pos++
            tokenEnd = pos
            tokenType = DriftTokenTypes.COMMENT
            return
        }

        // 4. Context-sensitive lexing by line state
        when (state) {
            STATE_LINE_START -> {
                if (matchesWordIgnoreCase(tokenStart, "match")) {
                    tokenEnd = tokenStart + 5
                    tokenType = DriftTokenTypes.MATCH_KEYWORD
                    state = STATE_MATCH_OUR
                } else if (matchesWordIgnoreCase(tokenStart, "game")) {
                    tokenEnd = tokenStart + 4
                    tokenType = DriftTokenTypes.GAME_KEYWORD
                    state = STATE_GAME_NUM
                } else if (matchesWordIgnoreCase(tokenStart, "opp")) {
                    tokenEnd = tokenStart + 3
                    tokenType = DriftTokenTypes.OPP_KEYWORD
                    state = STATE_GAME_NUM
                } else {
                    var pos = tokenStart + 1
                    while (pos < endOffset && !isHorizWs(buffer[pos]) && !isNewline(buffer[pos]) && buffer[pos] != '#') {
                        pos++
                    }
                    tokenEnd = pos
                    tokenType = TokenType.BAD_CHARACTER
                    state = STATE_LINE_ERROR
                }
            }

            STATE_LINE_ERROR -> {
                var pos = tokenStart + 1
                while (pos < endOffset && !isNewline(buffer[pos]) && buffer[pos] != '#') {
                    pos++
                }
                while (pos > tokenStart && isHorizWs(buffer[pos - 1])) pos--
                tokenEnd = maxOf(tokenStart + 1, pos)
                tokenType = TokenType.BAD_CHARACTER
            }

            STATE_MATCH_OUR -> {
                if (matchesWordIgnoreCase(tokenStart, "vs")) {
                    tokenEnd = tokenStart + 2
                    tokenType = DriftTokenTypes.VS_KEYWORD
                    state = STATE_MATCH_OPP
                } else {
                    val vsIdx = findVsAheadOnLine(tokenStart)
                    var rawEnd = if (vsIdx >= 0) vsIdx else tokenStart
                    if (vsIdx < 0) {
                        rawEnd = tokenStart
                        while (rawEnd < endOffset && !isNewline(buffer[rawEnd]) && buffer[rawEnd] != '#') rawEnd++
                    }
                    while (rawEnd > tokenStart && isHorizWs(buffer[rawEnd - 1])) rawEnd--
                    tokenEnd = maxOf(tokenStart + 1, rawEnd)
                    tokenType = DriftTokenTypes.TEAM_NAME
                }
            }

            STATE_MATCH_OPP -> {
                var rawEnd = tokenStart
                while (rawEnd < endOffset && !isNewline(buffer[rawEnd]) && buffer[rawEnd] != '#') rawEnd++
                while (rawEnd > tokenStart && isHorizWs(buffer[rawEnd - 1])) rawEnd--
                tokenEnd = maxOf(tokenStart + 1, rawEnd)
                tokenType = DriftTokenTypes.TEAM_NAME
            }

            STATE_GAME_NUM -> {
                if (ch.isDigit()) {
                    var pos = tokenStart + 1
                    while (pos < endOffset && buffer[pos].isDigit()) pos++
                    tokenEnd = pos
                    tokenType = DriftTokenTypes.NUMBER
                } else if (ch == ':') {
                    tokenEnd = tokenStart + 1
                    tokenType = DriftTokenTypes.COLON
                    state = STATE_ROLE_EXPECT
                } else {
                    tokenEnd = tokenStart + 1
                    tokenType = TokenType.BAD_CHARACTER
                }
            }

            STATE_ROLE_EXPECT -> {
                if (ch == '|') {
                    tokenEnd = tokenStart + 1
                    tokenType = DriftTokenTypes.PIPE
                } else if (ch == ':') {
                    tokenEnd = tokenStart + 1
                    tokenType = DriftTokenTypes.COLON
                } else {
                    var pos = tokenStart
                    while (pos < endOffset && !isHorizWs(buffer[pos]) && !isNewline(buffer[pos]) &&
                        buffer[pos] != '|' && buffer[pos] != ':' && buffer[pos] != '#'
                    ) {
                        pos++
                    }
                    val word = buffer.subSequence(tokenStart, pos).toString().lowercase(Locale.ROOT)
                    tokenEnd = maxOf(tokenStart + 1, pos)
                    if (word in ROLE_ALIASES) {
                        tokenType = DriftTokenTypes.ROLE_KEYWORD
                        state = STATE_CHAMP_EXPECT
                    } else {
                        tokenType = TokenType.BAD_CHARACTER
                    }
                }
            }

            STATE_CHAMP_EXPECT -> {
                if (ch == '|') {
                    tokenEnd = tokenStart + 1
                    tokenType = DriftTokenTypes.PIPE
                    state = STATE_ROLE_EXPECT
                } else {
                    var rawEnd = tokenStart
                    while (rawEnd < endOffset && !isNewline(buffer[rawEnd]) && buffer[rawEnd] != '|' && buffer[rawEnd] != '#') {
                        rawEnd++
                    }
                    while (rawEnd > tokenStart && isHorizWs(buffer[rawEnd - 1])) rawEnd--
                    tokenEnd = maxOf(tokenStart + 1, rawEnd)
                    tokenType = DriftTokenTypes.CHAMPION_NAME
                }
            }

            else -> {
                tokenEnd = tokenStart + 1
                tokenType = TokenType.BAD_CHARACTER
            }
        }
    }
}
