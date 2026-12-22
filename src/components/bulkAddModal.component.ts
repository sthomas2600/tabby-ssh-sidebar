import { Component } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { describeExpansion, expandPattern } from '../services/expand'

export interface BulkAddResult {
    /** Hostname and profile name, paired */
    entries: { host: string, name: string }[]
    /** Existing group to add to, or null when creating one */
    groupId: string | null
    newGroupName?: string
    /** Only the options explicitly set; anything omitted is left to inherit */
    options: Record<string, any>
}

interface GroupChoice {
    id: string
    name: string
}

@Component({
    template: `
        <div class="modal-header">
            <h5 class="modal-title">Add hosts in bulk</h5>
        </div>
        <div class="modal-body">

            <div class="rule mb-2" *ngFor="let rule of rules; let i = index; trackBy: trackByIndex">
                <div class="d-flex align-items-center mb-1">
                    <span class="rule-label">Rule {{ i + 1 }}</span>
                    <span class="text-muted small ms-2" *ngIf="ruleCount(rule) as n">
                        {{ n }} host{{ n === 1 ? '' : 's' }}
                    </span>
                    <div class="ms-auto"></div>
                    <button class="btn btn-sm btn-link py-0 text-danger"
                            *ngIf="rules.length > 1"
                            (click)="removeRule(i)">Remove</button>
                </div>

                <input type="text" class="form-control form-control-sm font-monospace mb-1"
                       spellcheck="false" autocapitalize="off"
                       placeholder="Host pattern, e.g. {fs,kam,apps}0{1,2}.z{1..3}.example.net"
                       [(ngModel)]="rule.host">

                <input type="text" class="form-control form-control-sm font-monospace"
                       spellcheck="false" autocapitalize="off"
                       placeholder="Name pattern - optional, defaults to the hostname"
                       [(ngModel)]="rule.name">

                <div class="small text-danger mt-1" *ngIf="ruleError(rule) as e">{{ e }}</div>
            </div>

            <button class="btn btn-sm btn-secondary mb-3" (click)="addRule()">
                Add another rule
            </button>

            <div class="form-text small mb-3">
                <code>&#123;a,b&#125;</code> or <code>(a|b)</code> for alternatives,
                <code>&#123;1..3&#125;</code> or <code>[1-3]</code> for ranges
                (<code>[01-12]</code> keeps the padding). Everything else is literal.
                A name pattern must expand to the same count as its host pattern.
            </div>

            <div class="alert alert-danger py-2 px-3 small" *ngIf="overlapWithin.length">
                <strong>{{ overlapWithin.length }} hostname(s) are produced by more than one rule</strong>
                and would only be created once: {{ overlapWithin.slice(0, 4).join(', ') }}
            </div>

            <div class="alert alert-secondary py-2 px-3 small" *ngIf="!error && entries.length">
                <div><strong>{{ entries.length }}</strong> host{{ entries.length === 1 ? '' : 's' }} will be created.</div>
                <div class="mt-2 preview font-monospace">
                    <div *ngFor="let e of previewEntries">
                        {{ e.name }}<span class="text-muted" *ngIf="e.name !== e.host"> &mdash; {{ e.host }}</span>
                    </div>
                    <div class="text-muted" *ngIf="entries.length > previewEntries.length">
                        and {{ entries.length - previewEntries.length }} more&hellip;
                    </div>
                </div>
            </div>

            <div class="alert alert-warning py-2 px-3 small" *ngIf="duplicateHosts.length">
                <strong>{{ duplicateHosts.length }} already exist</strong> and will be skipped:
                {{ duplicateHosts.slice(0, 5).join(', ')
                }}{{ duplicateHosts.length > 5 ? ', and ' + (duplicateHosts.length - 5) + ' more' : '' }}
            </div>

            <hr>

            <div class="mb-3">
                <label class="form-label small">Group</label>
                <select class="form-select" [(ngModel)]="groupId">
                    <option [ngValue]="null">&mdash; New group &mdash;</option>
                    <option [ngValue]="''">Ungrouped</option>
                    <option *ngFor="let g of groups" [ngValue]="g.id">{{ g.name }}</option>
                </select>
            </div>

            <div class="mb-3" *ngIf="groupId === null">
                <label class="form-label small">New group name</label>
                <input type="text" class="form-control" [(ngModel)]="newGroupName">
            </div>

            <div class="small text-muted mb-2">
                Port, username and authentication are deliberately left unset so these hosts inherit
                from the group. Set them on the group once, and every host follows.
            </div>

            <button class="btn btn-sm btn-link px-0" (click)="showOverrides = !showOverrides">
                {{ showOverrides ? 'Hide' : 'Set' }} per-host values anyway
            </button>

            <div class="row g-2 mt-1" *ngIf="showOverrides">
                <div class="col">
                    <label class="form-label small">Username</label>
                    <input type="text" class="form-control form-control-sm" [(ngModel)]="user">
                </div>
                <div class="col">
                    <label class="form-label small">Port</label>
                    <input type="number" class="form-control form-control-sm" [(ngModel)]="port">
                </div>
                <div class="col-12 small text-warning" *ngIf="user || port">
                    Storing these on every host is what stops them following the group later.
                </div>
            </div>
        </div>
        <div class="modal-footer">
            <button class="btn btn-secondary" (click)="cancel()">Cancel</button>
            <button class="btn btn-primary" [disabled]="!canCreate" (click)="create()">
                Create {{ creatableCount }} host{{ creatableCount === 1 ? '' : 's' }}
            </button>
        </div>
    `,
    styles: [`
        .rule {
            border: 1px solid var(--bs-border-color);
            border-radius: 6px;
            padding: 8px 10px;
        }

        .rule-label {
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            opacity: 0.65;
        }

        .preview {
            font-size: 11.5px;
            max-height: 9rem;
            overflow-y: auto;
            line-height: 1.5;
        }
    `],
})
export class BulkAddModalComponent {
    groups: GroupChoice[] = []
    /** Hosts already present, so the dialog can say what it will skip */
    existingHosts = new Set<string>()

    rules: { host: string, name: string }[] = [{ host: '', name: '' }]
    groupId: string | null = null
    newGroupName = ''

    showOverrides = false
    user = ''
    port: number | null = null

    constructor(private modalInstance: NgbActiveModal) { }

    trackByIndex(index: number): number {
        return index
    }

    addRule(): void {
        this.rules = [...this.rules, { host: '', name: '' }]
    }

    removeRule(index: number): void {
        this.rules = this.rules.filter((_, i) => i !== index)
    }

    /** Why this one rule cannot be used, or null. */
    ruleError(rule: { host: string, name: string }): string | null {
        if (!rule.host.trim()) {
            return null
        }
        const hosts = describeExpansion(rule.host)
        if (hosts.error) {
            return `Host pattern: ${hosts.error}`
        }
        if (!rule.name.trim()) {
            return null
        }
        const names = describeExpansion(rule.name)
        if (names.error) {
            return `Name pattern: ${names.error}`
        }
        if (names.count !== hosts.count) {
            return `This name pattern makes ${names.count} names but its host pattern makes ${hosts.count}; they are paired in order, so the counts have to match.`
        }
        return null
    }

    ruleCount(rule: { host: string, name: string }): number {
        return this.ruleError(rule) ? 0 : describeExpansion(rule.host).count
    }

    get error(): string | null {
        for (let i = 0; i < this.rules.length; i++) {
            const e = this.ruleError(this.rules[i])
            if (e) {
                return `Rule ${i + 1}: ${e}`
            }
        }
        return null
    }

    private entriesForRule(rule: { host: string, name: string }): { host: string, name: string }[] {
        if (this.ruleError(rule) || !rule.host.trim()) {
            return []
        }
        try {
            const hosts = expandPattern(rule.host)
            const names = rule.name.trim() ? expandPattern(rule.name) : hosts
            return hosts.map((host, i) => ({ host, name: names[i] ?? host }))
        } catch {
            return []
        }
    }

    /** Every rule's output, with hostnames produced twice collapsed to one. */
    get entries(): { host: string, name: string }[] {
        const seen = new Set<string>()
        const out: { host: string, name: string }[] = []
        for (const rule of this.rules) {
            for (const entry of this.entriesForRule(rule)) {
                const key = entry.host.toLowerCase()
                if (seen.has(key)) {
                    continue
                }
                seen.add(key)
                out.push(entry)
            }
        }
        return out
    }

    /** Hostnames more than one rule produces - worth saying rather than silently deduping. */
    get overlapWithin(): string[] {
        const seen = new Set<string>()
        const dupes = new Set<string>()
        for (const rule of this.rules) {
            for (const entry of this.entriesForRule(rule)) {
                const key = entry.host.toLowerCase()
                if (seen.has(key)) {
                    dupes.add(entry.host)
                }
                seen.add(key)
            }
        }
        return [...dupes]
    }

    get previewEntries(): { host: string, name: string }[] {
        return this.entries.slice(0, 8)
    }

    get duplicateHosts(): string[] {
        return this.entries.map(e => e.host).filter(h => this.existingHosts.has(h.toLowerCase()))
    }

    get creatableCount(): number {
        return this.entries.length - this.duplicateHosts.length
    }

    get canCreate(): boolean {
        if (this.error || this.creatableCount < 1) {
            return false
        }
        if (this.groupId === null && !this.newGroupName.trim()) {
            return false
        }
        return true
    }

    create(): void {
        const options: Record<string, any> = {}
        if (this.user.trim()) {
            options.user = this.user.trim()
        }
        if (this.port) {
            options.port = Number(this.port)
        }

        const skip = new Set(this.duplicateHosts.map(h => h.toLowerCase()))
        const entries = this.entries.filter(e => !skip.has(e.host.toLowerCase()))

        this.modalInstance.close({
            entries,
            groupId: this.groupId,
            newGroupName: this.newGroupName.trim() || undefined,
            options,
        } as BulkAddResult)
    }

    cancel(): void {
        this.modalInstance.dismiss()
    }
}
