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

            <div class="mb-3">
                <label class="form-label small">Host pattern</label>
                <input type="text" class="form-control font-monospace"
                       spellcheck="false" autocapitalize="off"
                       placeholder="{fs,kam,apps}0{1,2}.z{1..3}.example.net"
                       [(ngModel)]="hostPattern">
                <div class="form-text small">
                    <code>&#123;a,b&#125;</code> or <code>(a|b)</code> for alternatives,
                    <code>&#123;1..3&#125;</code> or <code>[1-3]</code> for ranges
                    (<code>[01-12]</code> keeps the padding). Everything else is literal.
                </div>
            </div>

            <div class="mb-3">
                <label class="form-label small">
                    Profile name pattern
                    <span class="text-muted">&mdash; optional, defaults to the hostname</span>
                </label>
                <input type="text" class="form-control font-monospace"
                       spellcheck="false" autocapitalize="off"
                       placeholder="(fs|kam|apps)0[1-2] / z[1-3]"
                       [(ngModel)]="namePattern">
                <div class="form-text small">
                    Expanded the same way and paired in order, so it must produce the same count.
                </div>
            </div>

            <div class="alert alert-danger py-2 px-3 small" *ngIf="error">{{ error }}</div>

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

    hostPattern = ''
    namePattern = ''
    groupId: string | null = null
    newGroupName = ''

    showOverrides = false
    user = ''
    port: number | null = null

    constructor(private modalInstance: NgbActiveModal) { }

    get error(): string | null {
        if (!this.hostPattern.trim()) {
            return null
        }
        const hosts = describeExpansion(this.hostPattern)
        if (hosts.error) {
            return `Host pattern: ${hosts.error}`
        }
        if (!this.namePattern.trim()) {
            return null
        }
        const names = describeExpansion(this.namePattern)
        if (names.error) {
            return `Name pattern: ${names.error}`
        }
        if (names.count !== hosts.count) {
            return `The name pattern makes ${names.count} names but the host pattern makes ${hosts.count}. They have to match to be paired up.`
        }
        return null
    }

    get entries(): { host: string, name: string }[] {
        if (this.error || !this.hostPattern.trim()) {
            return []
        }
        try {
            const hosts = expandPattern(this.hostPattern)
            const names = this.namePattern.trim() ? expandPattern(this.namePattern) : hosts
            return hosts.map((host, i) => ({ host, name: names[i] ?? host }))
        } catch {
            return []
        }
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
