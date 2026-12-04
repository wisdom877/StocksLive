import SwiftUI

struct WorkView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = WorkStore()
    @State private var section = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack {
                    Text("工作").font(.system(size: 20, weight: .semibold))
                    Spacer()
                    Button { Task { await store.load(token: auth.token) } } label: {
                        Image(systemName: "arrow.clockwise").font(.system(size: 14)).frame(width: 36, height: 34)
                    }
                    .buttonStyle(.plain).accessibilityLabel("刷新工作安排")
                }
                .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)

                Picker("工作", selection: $section) {
                    Text("安排").tag(0)
                    Text("专注").tag(1)
                    Text("班表").tag(2)
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16).padding(.bottom, 8)

                Group {
                    switch section {
                    case 1: FocusView().toolbar(.hidden, for: .navigationBar)
                    case 2: ShiftView().toolbar(.hidden, for: .navigationBar)
                    default: scheduleList
                    }
                }
            }
            .background(AppBackground())
            .toolbar(.hidden, for: .navigationBar)
        }
        .task { await store.load(token: auth.token) }
    }

    private var scheduleList: some View {
        List {
                if !store.daily.isEmpty {
                    Section("每日提醒") {
                        ForEach(store.daily) { d in
                            HStack(spacing: 12) {
                                Text(d.time)
                                    .font(.system(size: 15, weight: .semibold, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                Text(d.text).font(.system(size: 15))
                            }
                            .frame(height: 34)
                        }
                    }
                }

                Section("待办 · \(store.pending.count)") {
                    if store.pending.isEmpty {
                        Text("今天没有排期").font(.footnote).foregroundStyle(.secondary)
                    }
                    ForEach(store.pending) { t in
                        row(t)
                    }
                }

                if !store.finished.isEmpty {
                    Section("已完成 · \(store.finished.count)") {
                        ForEach(store.finished) { t in
                            row(t)
                        }
                    }
                }

                if let e = store.error {
                    Section { Text(e).font(.footnote).foregroundStyle(.secondary) }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .refreshable { await store.load(token: auth.token) }
            .overlay {
                if store.loading && store.tasks.isEmpty { ProgressView() }
            }
        }
    }

    private func row(_ t: WorkTask) -> some View {
        Button {
            Task { await store.toggle(t, token: auth.token) }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: t.isDone ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 19))
                    .foregroundStyle(t.isDone ? Tokens.down : Color.secondary)
                VStack(alignment: .leading, spacing: 3) {
                    Text(t.title)
                        .font(.system(size: 15, weight: .medium))
                        .strikethrough(t.isDone, color: .secondary)
                        .foregroundStyle(t.isDone ? Color.secondary : Color.primary)
                        .lineLimit(2)
                    HStack(spacing: 6) {
                        Text(store.name(for: t.typeId))
                            .font(.system(size: 11, weight: .medium))
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color.secondary.opacity(0.12), in: Capsule())
                        Text(String(t.dueAt.suffix(11)))
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 6)
                if store.busyId == t.id {
                    ProgressView().scaleEffect(0.7)
                }
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
