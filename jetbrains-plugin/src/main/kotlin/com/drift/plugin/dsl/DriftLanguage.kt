package com.drift.plugin.dsl

import com.intellij.lang.Language
import com.intellij.openapi.fileTypes.LanguageFileType
import com.intellij.openapi.util.IconLoader
import javax.swing.Icon

object DriftLanguage : Language("d-Rift") {
    private fun readResolve(): Any = DriftLanguage
    override fun getDisplayName(): String = "d-Rift Series Plan"
}

object DriftIcons {
    @JvmField
    val FILE: Icon = IconLoader.getIcon("/icons/driftFile.svg", DriftIcons::class.java)
}

object DriftFileType : LanguageFileType(DriftLanguage) {
    override fun getName(): String = "d-Rift Series Plan"
    override fun getDescription(): String = "d-Rift Bo5 Hard Fearless Series Plan DSL"
    override fun getDefaultExtension(): String = "drift"
    override fun getIcon(): Icon = DriftIcons.FILE
}
