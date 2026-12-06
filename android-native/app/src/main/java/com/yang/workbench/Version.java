package com.yang.workbench;

/**
 * 版本号由构建脚本就地注入（取仓库根 VERSION），与 iOS / HD 同号。
 */
public final class Version {
    private Version() {}

    public static final String NAME = "__VERSION_NAME__";
    public static final String PLATFORM = "android";
}