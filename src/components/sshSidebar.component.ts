import { Component, OnInit, OnDestroy, HostBinding, Inject, HostListener, ViewChild, ElementRef, Injector } from '@angular/core'
import {
    ProfilesService,
    AppService,
    ConfigService,
    TranslateService,
    Profile,
    PartialProfile,
    ProfileProvider,
    BaseComponent,
    PlatformService,
    HostAppService,
    SelectorService,
    SelectorOption,
    NotificationsService,
} from 'tabby-core'
import { SSHProfile } from 'tabby-ssh'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import { Subject } from 'rxjs'
import { takeUntil, debounceTime } from 'rxjs/operators'
import deepClone from 'clone-deep'
import { InheritanceReport, analyseOptions, markerFor, meaningfulDuplicates, mergeDefaults } from '../services/inheritance'
import { InheritanceModalComponent, InheritanceResult } from './inheritanceModal.component'
import { NormalizeGroupModalComponent, NormalizeResult } from './normalizeGroupModal.component'
import { SetGroupPasswordModalComponent, SetGroupPasswordResult } from './setGroupPasswordModal.component'
import { BulkAddModalComponent, BulkAddResult } from './bulkAddModal.component'
import { NormalizeEntry, buildNormalizePlan } from '../services/normalize'

interface ProfileGroup {
    id: string
    name: string
    profiles: PartialProfile<SSHProfile>[]
    collapsed: boolean
    icon?: string
    color?: string
    /** Profiles inside that blank a group setting */
    blankCount?: number
    /** Profiles inside that shadow a group setting with their own copy */
    duplicateCount?: number
    /** Profiles inside that cannot connect because they have no host */
    noHostCount?: number
    /** Profiles inside that set something differing from the group */
    overrideCount?: number
    /** Pinned to the top of the list */
    favorite?: boolean
    /** Opted out of the collapsed-by-default behaviour */
    keepExpanded?: boolean
}

interface ContextMenuPosition {
    x: number
    y: number
}

/**
 * Persistent sidebar component that displays SSH connections
 * UI adapted from Tabby's ProfilesSettingsTab component
 */
@Component({
    selector: 'ssh-sidebar',
    template: `
        <div class="ssh-sidebar-container" [class.collapsed]="collapsed">
            <!-- Sidebar Header -->
            <div class="ssh-sidebar-header">
                <div class="ssh-sidebar-title">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                        <path d="M0 2.5A1.5 1.5 0 0 1 1.5 1h13A1.5 1.5 0 0 1 16 2.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 0 13.5v-11zM1.5 2a.5.5 0 0 0-.5.5v11a.5.5 0 0 0 .5.5h13a.5.5 0 0 0 .5-.5v-11a.5.5 0 0 0-.5-.5h-13z"/>
                        <path d="M3 4.5a.5.5 0 0 1 .5-.5h1a.5.5 0 0 1 .5.5v1a.5.5 0 0 1-.5.5h-1a.5.5 0 0 1-.5-.5v-1zm2 0h6a.5.5 0 0 1 0 1H5a.5.5 0 0 1 0-1zm0 2h6a.5.5 0 0 1 0 1H5a.5.5 0 0 1 0-1zm0 2h6a.5.5 0 0 1 0 1H5a.5.5 0 0 1 0-1zm0 2h6a.5.5 0 0 1 0 1H5a.5.5 0 0 1 0-1z"/>
                    </svg>
                    <span>SSH Connections</span>
                </div>
                <div class="ssh-sidebar-actions">
                    <button class="btn btn-link" (click)="openBulkAdd()" title="Add hosts in bulk">
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M8 2a.5.5 0 0 1 .5.5v5h5a.5.5 0 0 1 0 1h-5v5a.5.5 0 0 1-1 0v-5h-5a.5.5 0 0 1 0-1h5v-5A.5.5 0 0 1 8 2z"/>
                        </svg>
                    </button>
                    <button class="btn btn-link" (click)="toggleCollapse()" title="Hide sidebar">
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/>
                        </svg>
                    </button>
                </div>
            </div>

            <!-- Connection Count & Sort Bar -->
            <div class="ssh-sidebar-controls">
                <div class="ssh-sidebar-count" *ngIf="!selectedIds.length">
                    {{ connectionCountText }}
                </div>
                <div class="ssh-sidebar-count text-primary" *ngIf="selectedIds.length">
                    {{ selectedIds.length }} selected
                    <button class="btn btn-sm btn-link p-0 ms-2" (click)="clearRowSelection()">clear</button>
                    <button class="btn btn-sm btn-link p-0 ms-2 text-danger" (click)="deleteSelected()">delete</button>
                </div>
                <div class="ssh-sidebar-sort">
                    <button
                        class="btn btn-sm"
                        [class.active]="sortBy === 'name'"
                        (click)="setSortOrder('name')"
                        title="Sort by name">
                        Name
                    </button>
                    <button
                        class="btn btn-sm"
                        [class.active]="sortBy === 'host'"
                        (click)="setSortOrder('host')"
                        title="Sort by host">
                        Host
                    </button>
                    <button
                        class="btn btn-sm"
                        [class.active]="sortBy === 'recent'"
                        (click)="setSortOrder('recent')"
                        title="Sort by recent">
                        Recent
                    </button>
                </div>
            </div>

            <!-- Search Box -->
            <div class="ssh-sidebar-search">
                <div class="input-group">
                    <span class="input-group-text">
                        <i class="fas fa-fw fa-search"></i>
                    </span>
                    <input
                        type="search"
                        class="form-control"
                        placeholder="Filter"
                        [(ngModel)]="filter"
                        (input)="refreshFilteredProfiles()"
                    >
                </div>
            </div>

            <!-- Profiles List (Tabby-style) -->
            <div class="ssh-sidebar-list list-group">
                <ng-container *ngFor="let group of profileGroups">
                    <ng-container *ngIf="isGroupVisible(group)">
                        <!-- Group Header -->
                        <div class="list-group-item list-group-item-action d-flex align-items-center group-header"
                             [class.group-favorite]="group.favorite"
                             (click)="toggleGroupCollapse(group)"
                             (contextmenu)="onGroupContextMenu($event, group)">
                            <i class="fa fa-fw"
                               [class.fa-chevron-right]="!isGroupExpanded(group)"
                               [class.fa-chevron-down]="isGroupExpanded(group)"
                               [style.visibility]="group.profiles.length > 0 ? 'visible' : 'hidden'"></i>
                            <i class="fa-fw ms-1 group-icon"
                               [ngClass]="group.icon || 'far fa-folder'"
                               [style.color]="group.color || null"></i>
                            <i class="fas fa-star fa-fw group-star ms-1" *ngIf="group.favorite"
                               title="Favourite group"></i>
                            <span class="ms-2">{{ group.name }}</span>
                            <i class="fas fa-thumbtack fa-fw group-pin ms-2" *ngIf="group.keepExpanded"
                               title="Kept expanded"></i>
                            <span class="inherit-dot ms-2"
                                  *ngIf="group.blankCount || group.duplicateCount || group.noHostCount || group.overrideCount"
                                  [ngClass]="(group.blankCount || group.noHostCount) ? 'dot-blank'
                                             : group.duplicateCount ? 'dot-duplicate' : 'dot-override'"
                                  [title]="groupMarkerTitle(group)"></span>
                            <span class="me-auto"></span>

                            <span class="badge ms-1"
                                  [class.bg-secondary]="!isFiltered(group)"
                                  [class.text-bg-primary]="isFiltered(group)"
                                  [title]="isFiltered(group)
                                      ? visibleCountIn(group) + ' of ' + group.profiles.length + ' hosts match'
                                      : ''">
                                <i class="fas fa-filter me-1" *ngIf="isFiltered(group)"></i>{{ isFiltered(group)
                                    ? visibleCountIn(group) + ' of ' + group.profiles.length
                                    : group.profiles.length }}
                            </span>
                        </div>

                        <!-- The group's own filter: its own row, because the
                             header has no spare width in a 280px sidebar -->
                        <div class="group-filter-row"
                             *ngIf="isGroupExpanded(group) && group.profiles.length >= groupFilterThreshold">
                            <i class="fas fa-filter group-filter-icon"
                               [class.active]="hasGroupFilter(group)"></i>
                            <input type="search"
                                   class="group-filter"
                                   [placeholder]="'Filter ' + group.profiles.length + ' hosts...'"
                                   spellcheck="false"
                                   [ngModel]="groupFilters[group.id] || ''"
                                   (ngModelChange)="setGroupFilter(group, $event)"
                                   (keydown.escape)="clearGroupFilter(group)">
                            <button class="btn btn-link group-filter-clear"
                                    *ngIf="hasGroupFilter(group)"
                                    title="Clear this group's filter"
                                    (click)="clearGroupFilter(group)">
                                <i class="fas fa-circle-xmark"></i>
                            </button>
                        </div>

                        <!-- Group Profiles.
                             While filtering, collapsed groups open anyway: a group
                             only survives isGroupVisible() when it holds a match, and
                             hiding those matches behind the collapsed state made search
                             look broken - you would see the group header and none of
                             the hosts. Collapse is restored as soon as the filter clears. -->
                        <ng-container *ngIf="isGroupExpanded(group)">
                            <ng-container *ngFor="let profile of group.profiles">
                                <div class="list-group-item profile-item d-flex align-items-center"
                                     *ngIf="isProfileVisible(profile, group)"
                                     [class.active]="isActiveConnection(profile)"
                                     [class.unconnectable]="hasNoHost(profile)"
                                     [class.row-selected]="isRowSelected(profile)"
                                     (click)="onProfileClick($event, profile)"
                                     (contextmenu)="onProfileContextMenu($event, profile)">

                                    <!-- Profile Icon -->
                                    <profile-icon
                                        [icon]="profile.icon"
                                        [color]="profile.color">
                                    </profile-icon>

                                    <!-- Inheritance marker -->
                                    <span class="inherit-dot"
                                          *ngIf="markerFor(profile)"
                                          [ngClass]="'dot-' + markerFor(profile)"
                                          [title]="markerTitle(profile)"></span>

                                    <!-- Profile Name & Description -->
                                    <div class="profile-info">
                                        <div class="profile-name">{{ profile.name }}</div>
                                        <div class="profile-desc text-danger" *ngIf="hasNoHost(profile)">
                                            no host set
                                        </div>
                                        <div class="profile-desc text-muted"
                                             *ngIf="!hasNoHost(profile) && getDescription(profile)">
                                            {{ getDescription(profile) }}
                                        </div>
                                    </div>

                                    <div class="me-auto"></div>

                                    <!-- Launch Button -->
                                    <button class="btn btn-link btn-sm hover-reveal ms-1"
                                            (click)="$event.stopPropagation(); launchProfile(profile)"
                                            title="Launch connection">
                                        <i class="fas fa-play"></i>
                                    </button>

                                    <!-- Type Badge -->
                                    <span class="ms-1 badge" [ngClass]="'text-bg-' + getTypeColorClass(profile)">
                                        {{ getTypeLabel(profile) }}
                                    </span>
                                </div>
                            </ng-container>
                        </ng-container>
                    </ng-container>
                </ng-container>

                <!-- Empty State -->
                <div *ngIf="!hasVisibleProfiles()" class="ssh-sidebar-empty">
                    <div *ngIf="sshProfiles.length === 0">
                        <p>No SSH connections found</p>
                        <small>Create SSH profiles in Tabby settings</small>
                    </div>
                    <div *ngIf="sshProfiles.length > 0">
                        <p>No matches found</p>
                        <small>Try a different search term</small>
                    </div>
                </div>
            </div>

            <!-- Context Menu -->
            <div class="context-menu"
                 #contextMenu
                 *ngIf="contextMenuVisible"
                 [style.left.px]="contextMenuPosition.x"
                 [style.top.px]="contextMenuPosition.y">

                <!-- Group menu -->
                <ng-container *ngIf="contextMenuMode === 'group'">
                    <div class="context-menu-header">{{ contextMenuGroup?.name }}</div>
                    <div class="context-menu-divider"></div>
                    <div class="context-menu-item"
                         *ngIf="contextMenuGroup && contextMenuGroup.profiles.length"
                         (click)="contextMenuSetGroupPassword()">
                        <i class="fas fa-fw fa-key"></i>
                        <span>Set password for all hosts...</span>
                    </div>
                    <div class="context-menu-item"
                         *ngIf="contextMenuGroup && isEditableGroup(contextMenuGroup) && (contextMenuGroup.blankCount || contextMenuGroup.duplicateCount)"
                         (click)="contextMenuNormalizeGroup()">
                        <i class="fas fa-fw fa-sitemap"></i>
                        <span>Normalize inheritance...</span>
                    </div>
                    <div class="context-menu-item"
                         *ngIf="contextMenuGroup && isEditableGroup(contextMenuGroup)"
                         (click)="contextMenuEditGroup()">
                        <i class="fas fa-fw fa-edit"></i>
                        <span>Edit Group &amp; Defaults</span>
                    </div>
                    <div class="context-menu-divider"
                         *ngIf="contextMenuGroup && isEditableGroup(contextMenuGroup)"></div>
                    <div class="context-menu-item context-menu-item-danger"
                         *ngIf="contextMenuGroup && isEditableGroup(contextMenuGroup)"
                         (click)="contextMenuDeleteGroup()">
                        <i class="fas fa-fw fa-trash-alt"></i>
                        <span>Delete group...</span>
                    </div>
                    <div class="context-menu-item"
                         *ngIf="contextMenuGroup && !isEditableGroup(contextMenuGroup)"
                         (click)="contextMenuVisible = false">
                        <i class="fas fa-fw fa-info-circle"></i>
                        <span>Not a real group</span>
                    </div>
                    <div class="context-menu-item" (click)="contextMenuToggleFavoriteGroup()">
                        <i class="fas fa-fw"
                           [ngClass]="contextMenuGroup && isFavoriteGroup(contextMenuGroup) ? 'fa-star-half-stroke' : 'fa-star'"></i>
                        <span>{{ contextMenuGroup && isFavoriteGroup(contextMenuGroup)
                            ? 'Remove from favourites' : 'Add to favourites' }}</span>
                    </div>
                    <div class="context-menu-item" (click)="contextMenuToggleKeepExpanded()">
                        <i class="fas fa-fw fa-thumbtack"></i>
                        <span>{{ contextMenuGroup && isKeptExpanded(contextMenuGroup)
                            ? 'Stop keeping expanded' : 'Keep expanded' }}</span>
                    </div>
                    <div class="context-menu-divider"></div>
                    <div class="context-menu-item"
                         *ngIf="contextMenuGroup && contextMenuGroup.profiles.length"
                         (click)="contextMenuSelectGroup()">
                        <i class="fas fa-fw fa-check-double"></i>
                        <span>Select these {{ contextMenuGroup?.profiles?.length }} hosts</span>
                    </div>
                    <div class="context-menu-item" (click)="contextMenuCollapseGroup()">
                        <i class="fas fa-fw" [ngClass]="contextMenuGroup?.collapsed ? 'fa-chevron-down' : 'fa-chevron-right'"></i>
                        <span>{{ contextMenuGroup?.collapsed ? 'Expand' : 'Collapse' }}</span>
                    </div>
                </ng-container>

                <!-- Profile menu -->
                <ng-container *ngIf="contextMenuMode === 'profile'">
                <div class="context-menu-item" (click)="contextMenuLaunch()">
                    <i class="fas fa-fw fa-play"></i>
                    <span>Launch</span>
                </div>
                <div class="context-menu-item"
                     *ngIf="contextMenuProfile && !contextMenuProfile.isBuiltin"
                     (click)="contextMenuEdit()">
                    <i class="fas fa-fw fa-edit"></i>
                    <span>Edit</span>
                </div>
                <div class="context-menu-item" (click)="contextMenuDuplicate()">
                    <i class="fas fa-fw fa-copy"></i>
                    <span>Duplicate</span>
                </div>
                <div class="context-menu-item"
                     *ngIf="contextMenuProfile && contextMenuProfile.group"
                     (click)="contextMenuInheritance()">
                    <i class="fas fa-fw fa-sitemap"></i>
                    <span>Inheritance...</span>
                </div>
                <div class="context-menu-item" (click)="contextMenuCopySSHCommand()">
                    <i class="fas fa-fw fa-terminal"></i>
                    <span>Copy SSH Command</span>
                </div>
                <div class="context-menu-divider"></div>
                <div class="context-menu-item"
                     *ngIf="contextMenuProfile && !contextMenuProfile.isBuiltin"
                     (click)="contextMenuMoveToGroup()">
                    <i class="fas fa-fw fa-folder-open"></i>
                    <span>Move to Group...</span>
                </div>
                <div class="context-menu-divider"></div>
                <div class="context-menu-item"
                     *ngIf="contextMenuProfile && contextMenuProfile.id && !isProfileBlacklisted(contextMenuProfile)"
                     (click)="contextMenuBlacklist()">
                    <i class="fas fa-fw fa-eye-slash"></i>
                    <span>Hide from Selector</span>
                </div>
                <div class="context-menu-item"
                     *ngIf="contextMenuProfile && contextMenuProfile.id && isProfileBlacklisted(contextMenuProfile)"
                     (click)="contextMenuUnblacklist()">
                    <i class="fas fa-fw fa-eye"></i>
                    <span>Show in Selector</span>
                </div>
                <div class="context-menu-divider"></div>
                <div class="context-menu-item"
                     *ngIf="contextMenuProfile && contextMenuProfile.id && !isProfilePinned(contextMenuProfile)"
                     (click)="contextMenuPin()">
                    <i class="fas fa-fw fa-thumbtack"></i>
                    <span>Pin to Favorites</span>
                </div>
                <div class="context-menu-item"
                     *ngIf="contextMenuProfile && contextMenuProfile.id && isProfilePinned(contextMenuProfile)"
                     (click)="contextMenuUnpin()">
                    <i class="fas fa-fw fa-thumbtack" style="transform: rotate(45deg);"></i>
                    <span>Unpin from Favorites</span>
                </div>
                <div class="context-menu-divider"></div>
                <div class="context-menu-item context-menu-item-danger"
                     *ngIf="selectedIds.length > 1"
                     (click)="deleteSelected()">
                    <i class="fas fa-fw fa-trash-alt"></i>
                    <span>Delete {{ selectedIds.length }} selected</span>
                </div>
                <div class="context-menu-item context-menu-item-danger"
                     *ngIf="contextMenuProfile && !contextMenuProfile.isBuiltin && selectedIds.length < 2"
                     (click)="contextMenuDelete()">
                    <i class="fas fa-fw fa-trash-alt"></i>
                    <span>Delete</span>
                </div>
                </ng-container>
            </div>
        </div>
    `,
    styles: [`
        :host {
            display: block;
            height: 100%;
            width: 100%;
        }

        .ssh-sidebar-container {
            display: flex;
            flex-direction: column;
            height: 100%;
            background: var(--bs-body-bg);
            transition: all 0.3s ease;
        }

        .ssh-sidebar-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px 16px;
            border-bottom: 1px solid var(--bs-border-color);
            background: var(--bs-tertiary-bg);
        }

        .ssh-sidebar-title {
            display: flex;
            align-items: center;
            gap: 8px;
            font-weight: 600;
            font-size: 14px;
        }

        .ssh-sidebar-actions .btn {
            padding: 4px;
            opacity: 0.6;
        }

        .ssh-sidebar-actions .btn:hover {
            opacity: 1;
        }

        .ssh-sidebar-controls {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 8px 12px;
            border-bottom: 1px solid var(--bs-border-color);
            background: var(--bs-body-bg);
            font-size: 12px;
        }

        .ssh-sidebar-count {
            color: var(--bs-secondary-color);
            font-weight: 500;
        }

        .ssh-sidebar-sort {
            display: flex;
            gap: 4px;
        }

        .ssh-sidebar-sort .btn {
            padding: 2px 8px;
            font-size: 11px;
            border: 1px solid var(--bs-border-color);
            background: var(--bs-body-bg);
            color: var(--bs-body-color);
            opacity: 0.6;
            transition: all 0.2s ease;
        }

        .ssh-sidebar-sort .btn:hover {
            opacity: 0.9;
            background: var(--bs-tertiary-bg);
        }

        .ssh-sidebar-sort .btn.active {
            opacity: 1;
            background: var(--bs-primary);
            color: white;
            border-color: var(--bs-primary);
        }

        .ssh-sidebar-search {
            padding: 12px;
            border-bottom: 1px solid var(--bs-border-color);
        }

        .ssh-sidebar-search .input-group-text {
            background: var(--bs-tertiary-bg);
            border-right: none;
            color: var(--bs-secondary-color);
        }

        .ssh-sidebar-search input {
            background: var(--bs-tertiary-bg);
            border-left: none;
            color: var(--bs-body-color);
        }

        .ssh-sidebar-list {
            flex: 1;
            overflow-y: auto;
            padding: 0;
        }

        .ssh-sidebar-empty {
            padding: 40px 20px;
            text-align: center;
            color: var(--bs-secondary-color);
        }

        .ssh-sidebar-empty p {
            margin: 0 0 8px 0;
            font-weight: 500;
        }

        .ssh-sidebar-empty small {
            font-size: 12px;
        }

        /* Group Header Styling */
        .group-header {
            background: var(--bs-tertiary-bg);
            font-weight: 600;
            font-size: 13px;
            cursor: pointer;
            padding: 10px 16px;
        }

        .group-header:hover {
            background: var(--bs-secondary-bg);
        }

        /* Favourite groups: built from the theme's own accent, so it complements
           whatever Tabby theme is in use rather than introducing a new hue */
        .group-header.group-favorite {
            box-shadow: inset 2px 0 0 color-mix(in srgb, var(--bs-primary) 60%, transparent);
        }

        .group-star {
            color: var(--bs-primary);
            opacity: 0.6;
            font-size: 9px;
        }

        .group-pin {
            opacity: 0.45;
            font-size: 9px;
        }

        .group-filter-row {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 4px 12px 5px 30px;
            background: var(--bs-tertiary-bg);
            border-bottom: 1px solid var(--bs-border-color);
        }

        .group-filter-icon {
            font-size: 9px;
            opacity: 0.35;
            flex-shrink: 0;
        }

        .group-filter-icon.active {
            opacity: 1;
            color: var(--bs-primary);
        }

        .group-filter {
            flex: 1 1 auto;
            min-width: 0;
            padding: 2px 7px;
            font-size: 11px;
            color: var(--bs-body-color);
            background: var(--bs-body-bg);
            border: 1px solid var(--bs-border-color);
            border-radius: 4px;
        }

        .group-filter:focus {
            outline: none;
            border-color: var(--bs-primary);
        }

        .group-filter::placeholder {
            opacity: 0.5;
        }

        .group-filter-clear {
            padding: 0 2px;
            font-size: 11px;
            line-height: 1;
            color: var(--bs-primary);
            text-decoration: none;
            flex-shrink: 0;
        }

        .group-icon {
            opacity: 0.75;
            font-size: 12px;
        }

        /* Profile Item Styling */
        .profile-item {
            padding: 10px 12px 10px 12px;
            cursor: pointer;
            border-left: 3px solid transparent;
            transition: all 0.2s ease;
        }

        .profile-item:hover {
            background: var(--bs-tertiary-bg);
        }

        .profile-item.active {
            background: var(--bs-primary-bg-subtle);
            border-left-color: var(--bs-primary);
        }

        /* Inheritance marker */
        .inherit-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            flex-shrink: 0;
            margin-left: 4px;
        }

        .dot-duplicate { background: var(--bs-warning); }
        .dot-blank { background: var(--bs-danger); }
        .dot-nohost { background: var(--bs-danger); }
        .dot-override { background: var(--bs-info); }

        .profile-item.row-selected {
            background: var(--bs-primary-bg-subtle);
            box-shadow: inset 2px 0 0 var(--bs-primary);
        }

        .profile-item.unconnectable .profile-name {
            opacity: 0.7;
            text-decoration: underline dotted var(--bs-danger);
        }

        /* Profile Info */
        .profile-info {
            flex: 1;
            min-width: 0;
            margin-left: 8px;
        }

        .profile-name {
            font-weight: 500;
            font-size: 13px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .profile-desc {
            font-size: 11px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        /* Profile Icon Sizing */
        profile-icon {
            width: 1.25rem;
            flex-shrink: 0;
        }

        /* Hover Reveal Buttons */
        .hover-reveal {
            opacity: 0;
            transition: opacity 0.2s ease;
        }

        .profile-item:hover .hover-reveal {
            opacity: 1;
        }

        /* Badge Styling */
        .badge {
            font-size: 9px;
            padding: 2px 6px;
        }

        /* Button Styling */
        .btn-link {
            color: var(--bs-body-color);
            text-decoration: none;
        }

        .btn-link:hover {
            color: var(--bs-primary);
        }

        /* Context Menu Styling */
        .context-menu {
            position: fixed;
            background: var(--bs-body-bg);
            border: 1px solid var(--bs-border-color);
            border-radius: 6px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.3);
            z-index: 10000;
            min-width: 200px;
            padding: 4px 0;
            font-size: 13px;
            /* Never taller than the viewport - scroll instead of overflowing */
            max-height: calc(100vh - 16px);
            overflow-y: auto;
        }

        .context-menu-item {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 8px 16px;
            cursor: pointer;
            transition: background 0.2s ease;
            color: var(--bs-body-color);
        }

        .context-menu-item:hover {
            background: var(--bs-tertiary-bg);
        }

        .context-menu-item-danger {
            color: var(--bs-danger);
        }

        .context-menu-item-danger:hover {
            background: var(--bs-danger);
            color: white;
        }

        .context-menu-item i {
            width: 14px;
            text-align: center;
        }

        .context-menu-divider {
            height: 1px;
            background: var(--bs-border-color);
            margin: 4px 0;
        }

        .context-menu-header {
            padding: 6px 16px;
            font-size: 11px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: var(--bs-secondary-color);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
    `]
})
export class SSHSidebarComponent extends BaseComponent implements OnInit, OnDestroy {
    @HostBinding('class.ssh-sidebar') hostClass = true

    sshProfiles: PartialProfile<SSHProfile>[] = []
    profileGroups: ProfileGroup[] = []
    filter = ''
    collapsed = false
    configGroups: any[] = []
    sortBy: 'name' | 'host' | 'recent' = 'name'
    pinnedProfiles: string[] = [] // Array of profile IDs
    favoriteGroups: string[] = [] // Group IDs pinned to the top
    keepExpandedGroups: string[] = [] // Group IDs that stay open across refreshes
    /**
     * Groups opened by hand this session.
     *
     * Not persisted. The old code wrote every expand into
     * localStorage.profileGroupCollapsed, so any group ever clicked open had a
     * stored `false` that outlived the session and overrode the closed default.
     * Held in memory instead: a group stays open while you are working in it and
     * starts closed next time, unless Keep expanded says otherwise.
     */
    private sessionExpanded = new Set<string>()

    /**
     * Per-group filter text, keyed by group id.
     *
     * Short-lived on purpose: held in memory, cleared when the group collapses,
     * and gone on restart. Keyed by id rather than held on the group object
     * because the group list is rebuilt on every config change.
     */
    groupFilters: Record<string, string> = {}

    /** Below this many hosts a group is easy enough to scan without one. */
    readonly groupFilterThreshold = 10
    connectionCountText = ''

    // Template getters run on every change detection pass, and this list can be
    // hundreds of rows long. Anything that costs more than a map lookup has to be
    // computed on refresh instead of per render - notably descriptions, which go
    // through ProfilesService.getConfigProxyForProfile (four deepmerges plus a
    // ConfigProxy construction, per profile, per call).
    private descriptionCache = new Map<string, string | null>()
    private activeProfileIds = new Set<string>()
    private typeLabelCache = new Map<string, string>()
    private typeColorCache = new Map<string, string>()
    private inheritanceCache = new Map<string, InheritanceReport>()
    // Merged defaults depend only on provider and group, so they are shared
    private fallbackCache = new Map<string, any>()

    // Context menu state
    contextMenuVisible = false
    contextMenuMode: 'profile' | 'group' = 'profile'
    contextMenuPosition: ContextMenuPosition = { x: 0, y: 0 }
    contextMenuProfile: PartialProfile<SSHProfile> | null = null
    contextMenuGroup: ProfileGroup | null = null

    /** Ids of hosts picked out with Cmd/Ctrl-click, for acting on several at once */
    selectedIds: string[] = []

    @ViewChild('contextMenu') contextMenuElement?: ElementRef<HTMLElement>

    private destroy$ = new Subject<void>()
    public sidebarService: any = null  // Will be injected by the service

    constructor(
        private profiles: ProfilesService,
        private app: AppService,
        private config: ConfigService,
        private translate: TranslateService,
        private platform: PlatformService,
        private injector: Injector,
        private hostApp: HostAppService,
        private ngbModal: NgbModal,
        private selector: SelectorService,
        private notifications: NotificationsService,
        @Inject(ProfileProvider) private profileProviders: ProfileProvider<Profile>[],
    ) {
        super()
    }

    /**
     * Builds a profile ID in the same format Tabby's ProfilesService uses.
     * Used only as a fallback when ProfilesService.newProfile is unavailable.
     */
    private generateProfileId(profile: PartialProfile<Profile>): string {
        const slug = (profile.name || 'profile')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
        const uuid = typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`
        return `${profile.type}:custom:${slug}:${uuid}`
    }

    @HostListener('document:click', ['$event'])
    onDocumentClick(event: MouseEvent): void {
        // Close context menu when clicking outside. The row selection is left
        // alone: it is cleared by its own button, by launching something, or once
        // the action using it completes.
        this.contextMenuVisible = false
    }

    async ngOnInit(): Promise<void> {
        // Load config groups
        this.configGroups = this.config.store.groups || []

        // Load pinned profiles
        this.loadPinnedProfiles()

        // refreshProfiles() already rebuilds the groups, so calling
        // refreshProfileGroups() as well just did the whole job twice
        await this.refreshProfiles()

        // Watch for config changes (profiles added/deleted/modified)
        // Config changes include profile edits, additions, and deletions
        // Debounce to avoid multiple rapid refreshes
        this.config.changed$
            .pipe(
                takeUntil(this.destroy$),
                debounceTime(300)
            )
            .subscribe(async () => {
                this.configGroups = this.config.store.groups || []
                await this.refreshProfiles()
            })

        // Watch for tab changes to update active connection indicators
        this.app.tabsChanged$
            .pipe(takeUntil(this.destroy$))
            .subscribe(() => {
                this.refreshActiveConnections()
            })

        // Load collapsed state from config
        const pluginConfig = this.config.store.pluginConfig?.['ssh-sidebar'] || {}
        this.collapsed = pluginConfig.sidebarCollapsed || false
    }

    ngOnDestroy(): void {
        this.destroy$.next()
        this.destroy$.complete()
    }

    async refreshProfiles(): Promise<void> {
        const allProfiles = await this.profiles.getProfiles()
        this.sshProfiles = allProfiles.filter(p => {
            // Only include SSH profiles
            if (p.type !== 'ssh') {
                return false
            }

            // Exclude template profiles
            if (p.isTemplate) {
                return false
            }

            // Profiles with no host used to be excluded here. Hiding them meant a
            // broken profile silently vanished from the list, which is exactly when
            // it most needs looking at - and it invites creating a duplicate of
            // something that already exists. They are listed and flagged instead.
            return true
        }) as PartialProfile<SSHProfile>[]

        // Descriptions are expensive to derive, so build them once per refresh
        // rather than letting the template recompute them every render
        this.descriptionCache.clear()
        this.inheritanceCache.clear()
        this.fallbackCache.clear()
        for (const profile of this.sshProfiles) {
            this.descriptionCache.set(this.profileCacheKey(profile), this.computeDescription(profile))
            this.inheritanceCache.set(this.profileCacheKey(profile), this.buildInheritanceReport(profile))
        }

        await this.refreshProfileGroups()
    }

    /**
     * Classifies a profile's options against its group's defaults.
     *
     * The merged fallback (everything except the group layer) only depends on the
     * provider and the group, so it is cached per pair rather than rebuilt for
     * each of several hundred profiles.
     */
    private buildInheritanceReport(profile: PartialProfile<SSHProfile>): InheritanceReport {
        const profilesService = this.profiles as any
        const provider = this.profiles.providerForProfile(profile)
        const groupId = profile.group ?? ''

        const groupProviderDefaults = provider && profilesService.getProviderProfileGroupDefaults
            ? profilesService.getProviderProfileGroupDefaults(groupId, provider)
            : {}
        const groupOptions = groupProviderDefaults?.options ?? {}

        const fallbackKey = `${provider?.id ?? ''}|${groupId}`
        let fallback = this.fallbackCache.get(fallbackKey)
        if (!fallback) {
            const layers = profilesService.getProfileDefaults
                ? profilesService.getProfileDefaults(profile, { skipGroupDefaults: true })
                : []
            fallback = mergeDefaults(layers)?.options ?? {}
            this.fallbackCache.set(fallbackKey, fallback)
        }

        return analyseOptions(profile.options ?? {}, groupOptions, fallback)
    }

    private reportFor(profile: PartialProfile<Profile>): InheritanceReport | undefined {
        return this.inheritanceCache.get(this.profileCacheKey(profile))
    }

    /** A profile with no host cannot connect at all. */
    hasNoHost(profile: PartialProfile<SSHProfile>): boolean {
        return !profile.options?.host
    }

    /** 'nohost', 'blank', 'duplicate' or null - drives the dot on the sidebar row. */
    markerFor(profile: PartialProfile<SSHProfile>): string | null {
        if (this.hasNoHost(profile)) {
            return 'nohost'
        }
        const report = this.reportFor(profile)
        return report ? markerFor(report) : null
    }

    markerTitle(profile: PartialProfile<SSHProfile>): string {
        if (this.hasNoHost(profile)) {
            return 'No host set - this profile cannot connect'
        }
        const report = this.reportFor(profile)
        if (!report) {
            return ''
        }
        if (report.counts.blank) {
            return `${report.counts.blank} setting(s) blank while the group provides a value`
        }
        const duplicates = meaningfulDuplicates(report).length
        if (duplicates) {
            return `${duplicates} setting(s) stored here as well as on the group, so they will not follow group changes`
        }
        return `${report.counts.override} setting(s) set here that disagree with the group`
    }

    groupMarkerTitle(group: ProfileGroup): string {
        const parts: string[] = []
        if (group.noHostCount) {
            parts.push(`${group.noHostCount} profile(s) have no host and cannot connect`)
        }
        if (group.blankCount) {
            parts.push(`${group.blankCount} profile(s) blank a group setting`)
        }
        if (group.duplicateCount) {
            parts.push(`${group.duplicateCount} profile(s) store their own copy of a group setting`)
        }
        if (group.overrideCount) {
            parts.push(`${group.overrideCount} profile(s) set something that disagrees with the group`)
        }
        return parts.join('; ')
    }

    /**
     * tabby-ssh's published typings do not re-export PasswordStorageService even
     * though the shipped runtime does, so it is resolved through the injector
     * rather than imported. Typed to just the one method we call.
     */
    private get passwordStorage(): { savePassword (profile: any, password: string, username?: string): Promise<void> } | null {
        try {
            const { PasswordStorageService } = window['nodeRequire']('tabby-ssh')
            return this.injector.get(PasswordStorageService)
        } catch (error) {
            console.error('SSH Sidebar: PasswordStorageService is unavailable:', error)
            return null
        }
    }

    /**
     * Saves one password against every distinct connection in a group.
     *
     * PasswordStorageService keys a secret by host + port + username, read off
     * the object it is handed - so each profile must be resolved through
     * getConfigProxyForProfile first. Passing the raw profile would leave an
     * inherited username undefined, and savePassword returns silently without
     * saving when it has no account. Most profiles here inherit their username,
     * so that failure would be both total and invisible.
     */
    /**
     * Creates many hosts at once from a brace-expansion pattern.
     *
     * Only name, host and group are written. Port, username and auth are left
     * out on purpose so the new hosts inherit from their group - storing copies
     * on each one is precisely what stops them following group changes later.
     */
    async openBulkAdd(): Promise<void> {
        const modal = this.ngbModal.open(BulkAddModalComponent, { size: 'lg' })

        modal.componentInstance.groups = (this.config.store.groups || [])
            .filter(g => g?.id && g?.name)
            .map(g => ({ id: g.id, name: g.name }))
            .sort((a, b) => a.name.localeCompare(b.name))

        // So the dialog can say what it would skip rather than making duplicates
        modal.componentInstance.existingHosts = new Set(
            this.sshProfiles
                .map(p => p.options?.host?.toLowerCase())
                .filter((h): h is string => !!h),
        )

        // Default to the group the context menu was last opened on, if any
        if (this.contextMenuGroup && this.isEditableGroup(this.contextMenuGroup)) {
            modal.componentInstance.groupId = this.contextMenuGroup.id
        }

        const result: BulkAddResult | null = await modal.result.catch(() => null)
        if (!result?.entries.length) {
            return
        }

        await this.applyBulkAdd(result)
    }

    private async applyBulkAdd(result: BulkAddResult): Promise<void> {
        const profilesService = this.profiles as any
        let groupId = result.groupId

        try {
            if (groupId === null) {
                const group: any = { name: result.newGroupName, icon: 'far fa-folder' }
                if (profilesService.newProfileGroup) {
                    await profilesService.newProfileGroup(group, { genId: true })
                    groupId = group.id
                } else {
                    this.notifications.error('This version of Tabby cannot create profile groups from a plugin')
                    return
                }
            }

            for (const entry of result.entries) {
                const profile: any = {
                    type: 'ssh',
                    name: entry.name,
                    options: { host: entry.host, ...result.options },
                }
                if (groupId) {
                    profile.group = groupId
                }
                // newProfile assigns the id; writing straight to config.store.profiles
                // would leave it without one
                await profilesService.newProfile(profile)
            }

            await this.config.save()
            this.configGroups = this.config.store.groups || []
            await this.refreshProfiles()

            const where = result.newGroupName ? ` in ${result.newGroupName}` : ''
            this.notifications.info(`Created ${result.entries.length} host${result.entries.length === 1 ? '' : 's'}${where}`)
        } catch (error) {
            console.error('SSH Sidebar: bulk add failed:', error)
            this.notifications.error('Could not create the hosts - see the developer console')
        }
    }

    async contextMenuSetGroupPassword(): Promise<void> {
        const group = this.contextMenuGroup
        this.contextMenuVisible = false

        if (!group?.profiles.length) {
            return
        }

        interface Target {
            key: string
            effective: any
            name: string
        }

        const targets = new Map<string, Target>()
        const skipped: string[] = []

        for (const profile of group.profiles) {
            const effective = (this.profiles as any).getConfigProxyForProfile(profile)
            const host = effective?.options?.host
            const user = effective?.options?.user
            if (!host || !user) {
                skipped.push(profile.name ?? '(unnamed)')
                continue
            }
            const key = `${user}@${host}:${effective.options.port ?? 22}`
            if (!targets.has(key)) {
                targets.set(key, { key, effective, name: profile.name ?? key })
            }
        }

        if (!targets.size) {
            this.notifications.error('No host in this group has both a hostname and a username')
            return
        }

        const storage = this.passwordStorage
        if (!storage) {
            this.notifications.error('Tabby\'s password storage is unavailable, so passwords cannot be saved')
            return
        }

        const modal = this.ngbModal.open(SetGroupPasswordModalComponent)
        modal.componentInstance.groupName = group.name
        modal.componentInstance.connectionCount = targets.size
        modal.componentInstance.profileCount = group.profiles.length
        modal.componentInstance.skipped = skipped

        const result: SetGroupPasswordResult | null = await modal.result.catch(() => null)
        if (!result?.password) {
            return
        }

        let saved = 0
        const failed: string[] = []
        for (const target of targets.values()) {
            try {
                await storage.savePassword(target.effective, result.password)
                saved++
            } catch (error) {
                // Never include the password or the error's payload in the log
                console.error(`SSH Sidebar: could not save a password for ${target.key}`)
                failed.push(target.name)
            }
        }

        if (failed.length) {
            this.notifications.error(
                `Saved ${saved} of ${targets.size} passwords. Failed: ${failed.slice(0, 3).join(', ')}`)
        } else {
            this.notifications.info(
                `Saved the password for ${saved} connection${saved === 1 ? '' : 's'} in ${group.name}`)
        }
    }

    async contextMenuNormalizeGroup(): Promise<void> {
        const group = this.contextMenuGroup
        this.contextMenuVisible = false

        if (!group) {
            return
        }

        const candidates = group.profiles.map(profile => ({
            id: profile.id,
            name: profile.name,
            report: this.reportFor(profile) ?? this.buildInheritanceReport(profile),
        }))

        const plan = buildNormalizePlan(candidates)
        if (!plan.significant.length && !plan.tidy.length) {
            this.notifications.info('Nothing to normalize in this group')
            return
        }

        const modal = this.ngbModal.open(NormalizeGroupModalComponent, { size: 'lg' })
        modal.componentInstance.groupName = group.name
        modal.componentInstance.plan = plan

        const result: NormalizeResult | null = await modal.result.catch(() => null)
        if (!result || !result.entries.length) {
            return
        }

        await this.applyNormalize(result.entries)
    }

    /**
     * Deletes the planned keys from each profile they were planned for. A key is
     * only removed from the profiles the plan named, never blanket-applied, so a
     * profile whose value genuinely differs is left alone.
     */
    private async applyNormalize(entries: NormalizeEntry[]): Promise<void> {
        const byProfile = new Map<string, Set<string>>()
        for (const entry of entries) {
            for (const id of entry.profileIds) {
                if (!byProfile.has(id)) {
                    byProfile.set(id, new Set())
                }
                byProfile.get(id)!.add(entry.key)
            }
        }

        const profilesService = this.profiles as any
        let settings = 0

        for (const [id, keys] of byProfile) {
            const profile = this.sshProfiles.find(p => p.id === id)
            if (!profile) {
                continue
            }
            const updated: any = deepClone(profile)
            for (const key of keys) {
                delete updated.options?.[key]
                settings++
            }
            await profilesService.writeProfile(updated)
        }

        await this.config.save()
        await this.refreshProfiles()

        this.notifications.info(
            `Removed ${settings} redundant setting(s) from ${byProfile.size} profile(s)`)
    }

    async contextMenuInheritance(): Promise<void> {
        const profile = this.contextMenuProfile
        this.contextMenuVisible = false

        if (!profile) {
            return
        }

        const report = this.reportFor(profile) ?? this.buildInheritanceReport(profile)

        const modal = this.ngbModal.open(InheritanceModalComponent, { size: 'lg' })
        modal.componentInstance.profile = profile
        modal.componentInstance.report = report
        modal.componentInstance.profileName = profile.name ?? ''
        modal.componentInstance.groupName = profile.group
            ? this.configGroups.find(g => g?.id === profile.group)?.name ?? ''
            : ''

        const result: InheritanceResult | null = await modal.result.catch(() => null)
        if (!result || !result.inheritKeys.length) {
            return
        }

        await this.applyInherit(profile, result.inheritKeys)
    }

    /**
     * Deletes the named option keys so Tabby's own resolution takes over again.
     * This is the same outcome as ConfigProxy.__cleanup(), but for chosen keys
     * rather than every key that happens to match a default.
     */
    private async applyInherit(profile: PartialProfile<SSHProfile>, keys: string[]): Promise<void> {
        if (!profile.id) {
            this.notifications.error('This profile has no ID, so it cannot be updated from here')
            return
        }

        const updated: any = deepClone(profile)
        for (const key of keys) {
            delete updated.options?.[key]
        }

        await (this.profiles as any).writeProfile(updated)
        await this.config.save()
        await this.refreshProfiles()

        this.notifications.info(keys.length === 1
            ? '1 setting now inherits from the group'
            : `${keys.length} settings now inherit from the group`)
    }

    private profileCacheKey(profile: PartialProfile<Profile>): string {
        return profile.id ?? `name:${profile.name}`
    }

    /**
     * Recomputes which profiles have a live tab, plus the header count text.
     * Both used to be derived inside template getters, which meant walking every
     * profile and every open tab on each change detection pass.
     */
    private refreshActiveConnections(): void {
        const active = new Set<string>()
        for (const tab of this.app.tabs) {
            const tabProfile = (tab as any).profile
            if (tabProfile && tabProfile.type === 'ssh' && tabProfile.id) {
                active.add(tabProfile.id)
            }
        }
        this.activeProfileIds = active

        const total = this.sshProfiles.length
        let activeCount = 0
        for (const profile of this.sshProfiles) {
            if (profile.id && active.has(profile.id)) {
                activeCount++
            }
        }

        const plural = total !== 1 ? 's' : ''
        this.connectionCountText = activeCount === 0
            ? `${total} connection${plural}`
            : `${total} connection${plural} (${activeCount} active)`
    }

    async refreshProfileGroups(): Promise<void> {

        // Must run before sortProfiles - the 'recent' sort puts active
        // connections first, and reads this
        this.refreshActiveConnections()

        // Sort profiles first
        await this.sortProfiles()

        // Group profiles by their group property
        const grouped: { [key: string]: PartialProfile<SSHProfile>[] } = {}

        for (const profile of this.sshProfiles) {
            const groupId = profile.group || 'ungrouped'
            if (!grouped[groupId]) {
                grouped[groupId] = []
            }
            grouped[groupId].push(profile)
        }

        // Seed every configured group, so a group with no hosts in it yet - one
        // you have just created, or one you emptied - still shows up and can be
        // moved into. Groups used to be derived purely from the profiles, which
        // made a new group invisible until something was already in it.
        for (const configGroup of this.configGroups) {
            if (configGroup?.id && !grouped[configGroup.id]) {
                grouped[configGroup.id] = []
            }
        }

        // Convert to ProfileGroup array
        this.profileGroups = Object.entries(grouped).map(([groupId, profiles]) => {
            let groupName = groupId
            let groupIcon: string | undefined
            let groupColor: string | undefined

            if (groupId !== 'ungrouped') {
                // Try to resolve group ID to name from config
                const configGroup = this.configGroups.find(g => g.id === groupId)
                if (configGroup) {
                    groupName = configGroup.name
                    groupIcon = configGroup.icon
                    groupColor = configGroup.color
                }
            } else {
                groupName = 'Ungrouped'
            }

            return {
                id: groupId,
                name: groupName,
                profiles,
                // Closed unless kept open, or opened by hand this session
                collapsed: !this.keepExpandedGroups.includes(groupId)
                    && !this.sessionExpanded.has(groupId),
                favorite: this.favoriteGroups.includes(groupId),
                keepExpanded: this.keepExpandedGroups.includes(groupId),
                icon: groupIcon,
                color: groupColor,
            }
        })

        // Add Favorites group at the top if there are pinned profiles
        if (this.pinnedProfiles.length > 0) {
            const pinnedProfileObjects = this.sshProfiles.filter(p =>
                p.id && this.pinnedProfiles.includes(p.id)
            )

            if (pinnedProfileObjects.length > 0) {
                // Remove pinned profiles from other groups
                this.profileGroups.forEach(group => {
                    group.profiles = group.profiles.filter(p =>
                        !p.id || !this.pinnedProfiles.includes(p.id)
                    )
                })

                // Add Favorites group at the beginning
                this.profileGroups.unshift({
                    id: 'favorites',
                    name: '⭐ Favorites',
                    profiles: pinnedProfileObjects,
                    collapsed: !this.keepExpandedGroups.includes('favorites')
                        && !this.sessionExpanded.has('favorites'),
                    favorite: false,
                    keepExpanded: this.keepExpandedGroups.includes('favorites'),
                })
            }
        }

        // Drop empty synthetic groups ('ungrouped'), but keep empty real ones so
        // configured groups stay visible even when nothing is in them
        this.profileGroups = this.profileGroups.filter(group =>
            group.profiles.length > 0 || this.configGroups.some(g => g?.id === group.id)
        )

        // A group filter only makes sense while its group is open
        this.pruneGroupFilters()

        // Roll the per-profile reports up onto each group, so the header can show
        // whether anything inside shadows the group's own settings
        for (const group of this.profileGroups) {
            let blank = 0
            let duplicate = 0
            let override = 0
            let noHost = 0
            for (const profile of group.profiles) {
                if (this.hasNoHost(profile)) {
                    noHost++
                    continue
                }
                const report = this.reportFor(profile)
                if (!report) {
                    continue
                }
                if (report.counts.blank > 0) {
                    blank++
                } else if (meaningfulDuplicates(report).length > 0) {
                    duplicate++
                } else if (report.counts.override > 0) {
                    override++
                }
            }
            group.blankCount = blank
            group.duplicateCount = duplicate
            group.overrideCount = override
            group.noHostCount = noHost
        }

        // Sort groups: favorites first, ungrouped second, then alphabetically
        this.profileGroups.sort((a, b) => {
            if (a.id === 'favorites') return -1
            if (b.id === 'favorites') return 1
            // Favourited groups sit above everything else, in their own A-Z order
            if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
            if (a.favorite && b.favorite) return a.name.localeCompare(b.name)
            if (a.id === 'ungrouped') return -1
            if (b.id === 'ungrouped') return 1
            return a.name.localeCompare(b.name)
        })
    }

    async sortProfiles(): Promise<void> {
        if (this.sortBy === 'recent') {
            // Use Tabby's built-in recent profiles tracking
            const recentProfiles = await this.profiles.getRecentProfiles()
            const recentIds = recentProfiles.map(p => p.id)

            this.sshProfiles.sort((a, b) => {
                // Active connections always come first
                const aActive = this.isActiveConnection(a)
                const bActive = this.isActiveConnection(b)
                if (aActive && !bActive) return -1
                if (!aActive && bActive) return 1

                // Then sort by Tabby's recent profiles order
                const aIndex = recentIds.indexOf(a.id)
                const bIndex = recentIds.indexOf(b.id)

                if (aIndex !== -1 && bIndex !== -1) {
                    return aIndex - bIndex
                }
                if (aIndex !== -1) return -1
                if (bIndex !== -1) return 1
                return a.name.localeCompare(b.name)
            })
        } else {
            // Synchronous sorting for name and host
            this.sshProfiles.sort((a, b) => {
                switch (this.sortBy) {
                    case 'name':
                        return a.name.localeCompare(b.name)
                    case 'host':
                        const hostA = a.options?.host || ''
                        const hostB = b.options?.host || ''
                        return hostA.localeCompare(hostB)
                    default:
                        return 0
                }
            })
        }
    }

    async setSortOrder(sortBy: 'name' | 'host' | 'recent'): Promise<void> {
        this.sortBy = sortBy
        await this.refreshProfileGroups()
    }

    refreshFilteredProfiles(): void {
        // Filtering itself happens in the template via isProfileVisible. What
        // needs doing here is dropping group filters that have just gone out of
        // view: clearing the global box re-closes the groups it had opened, and a
        // filter left on one of those would still be narrowing a hidden list.
        this.pruneGroupFilters()
    }

    private pruneGroupFilters(): void {
        for (const id of Object.keys(this.groupFilters)) {
            const group = this.profileGroups.find(g => g.id === id)
            if (!group || !this.isGroupExpanded(group)) {
                delete this.groupFilters[id]
            }
        }
    }

    /**
     * Whether a group is showing its hosts.
     *
     * Searching deliberately does not open groups. Forcing them open put the
     * whole inventory back on screen, which is the behaviour we spent a while
     * getting rid of. Instead a search narrows which groups are listed and the
     * count badge says how many hosts inside each one matched, so you can see
     * where the matches are and open the one you want.
     */
    isGroupExpanded(group: ProfileGroup): boolean {
        return !group.collapsed
    }

    hasGroupFilter(group: ProfileGroup): boolean {
        return !!this.groupFilters[group.id]?.trim()
    }

    /** Either filter is narrowing this group, so the count needs explaining. */
    isFiltered(group: ProfileGroup): boolean {
        return this.hasGroupFilter(group) || (!!this.filter && !this.isGroupMatch(group))
    }

    setGroupFilter(group: ProfileGroup, value: string): void {
        if (value) {
            this.groupFilters[group.id] = value
        } else {
            delete this.groupFilters[group.id]
        }
    }

    clearGroupFilter(group: ProfileGroup): void {
        delete this.groupFilters[group.id]
    }

    /** How many of a group's hosts survive whichever filters are active. */
    visibleCountIn(group: ProfileGroup): number {
        if (!this.isFiltered(group)) {
            return group.profiles.length
        }
        return group.profiles.filter(p => this.isProfileVisible(p, group)).length
    }

    /** True when the filter matches the group's own name. */
    isGroupMatch(group: ProfileGroup): boolean {
        return !!this.filter && (group.name ?? '').toLowerCase().includes(this.filter.toLowerCase())
    }

    isGroupVisible(group: ProfileGroup): boolean {
        if (!this.filter) {
            return true
        }
        // A group shows either because its own name matches, or because
        // something inside it does
        return this.isGroupMatch(group) || group.profiles.some(x => this.isProfileVisible(x, group))
    }

    /**
     * The group is passed in so that searching for a group's name reveals
     * everything inside it. Matching only profile names meant typing a group
     * name returned nothing at all, which is the obvious thing to try first.
     */
    isProfileVisible(profile: PartialProfile<Profile>, group?: ProfileGroup): boolean {
        const searchText = (profile.name + '$' + (this.getDescription(profile) ?? '')).toLowerCase()

        // A group's own filter narrows within it, on top of the global one
        if (group) {
            const groupFilter = this.groupFilters[group.id]?.trim().toLowerCase()
            if (groupFilter && !searchText.includes(groupFilter)) {
                return false
            }
        }

        if (!this.filter) {
            return true
        }
        if (group && this.isGroupMatch(group)) {
            return true
        }
        return searchText.includes(this.filter.toLowerCase())
    }

    hasVisibleProfiles(): boolean {
        return this.profileGroups.some(g => this.isGroupVisible(g))
    }

    getDescription(profile: PartialProfile<Profile>): string | null {
        const key = this.profileCacheKey(profile)
        const cached = this.descriptionCache.get(key)
        if (cached !== undefined) {
            return cached
        }
        const computed = this.computeDescription(profile)
        this.descriptionCache.set(key, computed)
        return computed
    }

    private computeDescription(profile: PartialProfile<Profile>): string | null {
        // Try to use ProfilesService method if available, otherwise construct manually
        if (this.profiles.getDescription) {
            return this.profiles.getDescription(profile)
        }

        // Fallback: construct description for SSH profiles
        const sshProfile = profile as PartialProfile<SSHProfile>
        if (sshProfile.options) {
            const user = sshProfile.options.user || 'root'
            const host = sshProfile.options.host || 'unknown'
            const port = sshProfile.options.port || 22
            return `${user}@${host}${port !== 22 ? ':' + port : ''}`
        }
        return null
    }

    getTypeLabel(profile: PartialProfile<Profile>): string {
        // Keyed by profile type - the label only ever depends on the provider
        const typeKey = profile.type ?? ''
        const cached = this.typeLabelCache.get(typeKey)
        if (cached !== undefined) {
            return cached
        }

        const provider = this.profiles.providerForProfile(profile)
        const name = provider?.name
        const label = name === 'Local terminal'
            ? ''
            : name ? this.translate.instant(name) : this.translate.instant('Unknown')

        this.typeLabelCache.set(typeKey, label)
        return label
    }

    getTypeColorClass(profile: PartialProfile<Profile>): string {
        const typeKey = profile.type ?? ''
        const cached = this.typeColorCache.get(typeKey)
        if (cached !== undefined) {
            return cached
        }

        const provider = this.profiles.providerForProfile(profile)
        const colorClass = {
            ssh: 'secondary',
            serial: 'success',
            telnet: 'info',
            'split-layout': 'primary',
        }[provider?.id ?? ''] ?? 'warning'

        this.typeColorCache.set(typeKey, colorClass)
        return colorClass
    }

    toggleGroupCollapse(group: ProfileGroup): void {
        // Collapsing something marked "keep expanded" is a clear signal that you
        // no longer want it kept expanded - otherwise the next refresh would
        // reopen it and the click would look broken
        if (!group.collapsed && this.isKeptExpanded(group)) {
            this.keepExpandedGroups = this.keepExpandedGroups.filter(id => id !== group.id)
            group.keepExpanded = false
            this.saveGroupPreferences()
        }

        if (group.profiles.length === 0) {
            return
        }
        group.collapsed = !group.collapsed
        if (group.collapsed) {
            this.sessionExpanded.delete(group.id)
            // Short-lived by design: closing a group forgets what you were
            // looking for inside it
            delete this.groupFilters[group.id]
        } else {
            this.sessionExpanded.add(group.id)
        }
    }

    /**
     * Rows launch on a plain click, so selection is on Cmd/Ctrl-click. That way
     * the common action stays a single click and nothing is selected by accident.
     */
    onProfileClick(event: MouseEvent, profile: PartialProfile<SSHProfile>): void {
        if (event.ctrlKey || event.metaKey) {
            event.preventDefault()
            event.stopPropagation()
            this.toggleRowSelection(profile)
            return
        }
        if (this.selectedIds.length) {
            // A plain click while a selection is up means "I am done selecting"
            this.clearRowSelection()
        }
        this.launchProfile(profile)
    }

    isRowSelected(profile: PartialProfile<Profile>): boolean {
        return !!profile.id && this.selectedIds.includes(profile.id)
    }

    toggleRowSelection(profile: PartialProfile<Profile>): void {
        if (!profile.id) {
            this.notifications.error('That profile has no ID, so it cannot be selected')
            return
        }
        this.selectedIds = this.isRowSelected(profile)
            ? this.selectedIds.filter(id => id !== profile.id)
            : [...this.selectedIds, profile.id]
    }

    clearRowSelection(): void {
        this.selectedIds = []
    }

    contextMenuSelectGroup(): void {
        const group = this.contextMenuGroup
        this.contextMenuVisible = false
        if (!group) {
            return
        }
        const ids = group.profiles.map(p => p.id).filter((id): id is string => !!id)
        this.selectedIds = [...new Set([...this.selectedIds, ...ids])]
    }

    /**
     * Deletes every selected host. Goes through ProfilesService.deleteProfile so
     * each one's provider cleanup runs - for SSH that removes the saved password
     * - and its hotkey entry is dropped.
     */
    async deleteSelected(): Promise<void> {
        this.contextMenuVisible = false

        const profiles = this.sshProfiles.filter(p => p.id && this.selectedIds.includes(p.id))
        if (!profiles.length) {
            this.clearRowSelection()
            return
        }

        const sample = profiles.slice(0, 5).map(p => p.name).join(', ')
        const more = profiles.length > 5 ? `, and ${profiles.length - 5} more` : ''
        const result = await this.platform.showMessageBox({
            type: 'warning',
            message: `Delete ${profiles.length} host${profiles.length === 1 ? '' : 's'}?\n\n${sample}${more}\n\nThis cannot be undone.`,
            buttons: [this.translate.instant('Delete'), this.translate.instant('Cancel')],
            defaultId: 1,
            cancelId: 1,
        })
        if (result.response !== 0) {
            return
        }

        const profilesService = this.profiles as any
        let deleted = 0
        for (const profile of profiles) {
            try {
                if (profilesService.deleteProfile) {
                    await profilesService.deleteProfile(profile)
                } else {
                    this.config.store.profiles = this.config.store.profiles.filter(p => p.id !== profile.id)
                }
                deleted++
            } catch (error) {
                console.error(`SSH Sidebar: could not delete ${profile.name}:`, error)
            }
        }

        await this.config.save()
        this.clearRowSelection()
        await this.refreshProfiles()

        this.notifications.info(`Deleted ${deleted} host${deleted === 1 ? '' : 's'}`)
    }

    /**
     * Deletes a group, asking what to do with the hosts inside it the way Tabby's
     * own settings tab does - they can move to Ungrouped or go with it.
     */
    async contextMenuDeleteGroup(): Promise<void> {
        const group = this.contextMenuGroup
        this.contextMenuVisible = false

        if (!group || !this.isEditableGroup(group)) {
            return
        }

        const stored = (this.config.store.groups || []).find(g => g?.id === group.id)
        if (!stored) {
            return
        }

        const count = group.profiles.length
        const confirm = await this.platform.showMessageBox({
            type: 'warning',
            message: `Delete the group "${group.name}"?`,
            buttons: [this.translate.instant('Delete'), this.translate.instant('Cancel')],
            defaultId: 1,
            cancelId: 1,
        })
        if (confirm.response !== 0) {
            return
        }

        let deleteProfiles = false
        if (count > 0) {
            const choice = await this.platform.showMessageBox({
                type: 'warning',
                message: `What should happen to the ${count} host${count === 1 ? '' : 's'} in it?`,
                buttons: [
                    this.translate.instant('Move to Ungrouped'),
                    `Delete ${count === 1 ? 'it' : 'them'} too`,
                    this.translate.instant('Cancel'),
                ],
                defaultId: 0,
                cancelId: 2,
            })
            if (choice.response === 2) {
                return
            }
            deleteProfiles = choice.response === 1
        }

        const profilesService = this.profiles as any
        try {
            if (profilesService.deleteProfileGroup) {
                await profilesService.deleteProfileGroup(stored, { deleteProfiles })
            } else {
                this.notifications.error('This version of Tabby cannot delete profile groups from a plugin')
                return
            }
            await this.config.save()
            this.configGroups = this.config.store.groups || []
            this.clearRowSelection()
            await this.refreshProfiles()

            this.notifications.info(deleteProfiles
                ? `Deleted "${group.name}" and ${count} host${count === 1 ? '' : 's'}`
                : `Deleted "${group.name}"; its hosts moved to Ungrouped`)
        } catch (error) {
            console.error('SSH Sidebar: could not delete the group:', error)
            this.notifications.error('Could not delete the group - see the developer console')
        }
    }

    launchProfile(profile: PartialProfile<Profile>): void {
        if (this.hasNoHost(profile as PartialProfile<SSHProfile>)) {
            this.notifications.error(`"${profile.name}" has no host set, so it cannot connect. Edit it to add one, or delete it.`)
            return
        }

        if (this.profiles.openNewTabForProfile) {
            this.profiles.openNewTabForProfile(profile)
        } else {
            // Fallback to launchProfile method
            (this.profiles as any).launchProfile(profile)
        }
    }

    isActiveConnection(profile: PartialProfile<SSHProfile>): boolean {
        // Set lookup - the set is rebuilt on refresh and whenever tabs change
        return !!profile.id && this.activeProfileIds.has(profile.id)
    }

    isProfileBlacklisted(profile: PartialProfile<Profile>): boolean {
        return profile.id && this.config.store.profileBlacklist.includes(profile.id)
    }

    getConnectionCountText(): string {
        return this.connectionCountText
    }

    toggleCollapse(): void {
        // If the service is available, use it to hide the sidebar completely
        if (this.sidebarService) {
            this.sidebarService.hide()
        } else {
            // Fallback: just collapse internally
            this.collapsed = !this.collapsed

            // Save state to config
            const pluginConfig = this.config.store.pluginConfig || {}
            if (!pluginConfig['ssh-sidebar']) {
                pluginConfig['ssh-sidebar'] = {}
            }
            pluginConfig['ssh-sidebar'].sidebarCollapsed = this.collapsed
            this.config.store.pluginConfig = pluginConfig
            this.config.save()
        }
    }

    // Context Menu Methods
    onProfileContextMenu(event: MouseEvent, profile: PartialProfile<SSHProfile>): void {
        event.preventDefault()
        event.stopPropagation()

        this.contextMenuMode = 'profile'
        this.contextMenuGroup = null
        this.contextMenuProfile = profile
        this.contextMenuPosition = {
            x: event.clientX,
            y: event.clientY,
        }
        this.contextMenuVisible = true

        // The menu is created by *ngIf, so it cannot be measured until Angular
        // has rendered it. Its height also varies with which items are visible
        // (pin/unpin, hide/show, delete), so it has to be measured rather than
        // assumed.
        setTimeout(() => this.keepContextMenuOnScreen())
    }

    /**
     * Flips the context menu back over the cursor when it would otherwise run
     * off the bottom or right edge of the window, the way a native menu does.
     */
    private keepContextMenuOnScreen(): void {
        const menu = this.contextMenuElement?.nativeElement
        if (!menu) {
            return
        }

        const margin = 8
        const width = menu.offsetWidth
        const height = menu.offsetHeight
        let { x, y } = this.contextMenuPosition

        if (x + width + margin > window.innerWidth) {
            // Prefer opening to the left of the cursor, then clamp
            x = x - width >= margin ? x - width : Math.max(margin, window.innerWidth - width - margin)
        }

        if (y + height + margin > window.innerHeight) {
            // Prefer opening above the cursor, then clamp
            y = y - height >= margin ? y - height : Math.max(margin, window.innerHeight - height - margin)
        }

        this.contextMenuPosition = { x, y }
    }

    onGroupContextMenu(event: MouseEvent, group: ProfileGroup): void {
        event.preventDefault()
        event.stopPropagation()

        this.contextMenuMode = 'group'
        this.contextMenuProfile = null
        this.contextMenuGroup = group
        this.contextMenuPosition = {
            x: event.clientX,
            y: event.clientY,
        }
        this.contextMenuVisible = true

        setTimeout(() => this.keepContextMenuOnScreen())
    }

    /**
     * 'favorites' and 'ungrouped' are synthesised by this sidebar rather than
     * stored in config.store.groups, so there is nothing to edit for them.
     */
    isEditableGroup(group: ProfileGroup): boolean {
        if (group.id === 'favorites' || group.id === 'ungrouped') {
            return false
        }
        return (this.config.store.groups || []).some(g => g.id === group.id)
    }

    contextMenuCollapseGroup(): void {
        if (this.contextMenuGroup) {
            this.toggleGroupCollapse(this.contextMenuGroup)
        }
        this.contextMenuVisible = false
    }

    async contextMenuEditGroup(): Promise<void> {
        const target = this.contextMenuGroup
        this.contextMenuVisible = false

        if (!target || !this.isEditableGroup(target)) {
            return
        }

        // Edit the real stored group, not the display object this sidebar builds
        const storedGroup = (this.config.store.groups || []).find(g => g.id === target.id)
        if (!storedGroup) {
            return
        }

        try {
            const result = await this.showProfileGroupEditModal(deepClone(storedGroup))
            if (!result) {
                return
            }

            // Strip the fields Tabby's own settings tab strips before writing
            const toWrite: any = { ...result }
            delete toWrite.collapsed
            delete toWrite.children

            await (this.profiles as any).writeProfileGroup(toWrite)
            await this.config.save()

            this.configGroups = this.config.store.groups || []
            await this.refreshProfiles()
        } catch (error) {
            console.error('SSH Sidebar: failed to edit the group:', error)
        }
    }

    /**
     * Mirrors ProfilesSettingsTabComponent.showProfileGroupEditModal - the group
     * modal can hand back a provider, meaning "now edit this group's defaults for
     * that provider", after which we return to the group modal.
     */
    private async showProfileGroupEditModal(group: any): Promise<any | null> {
        const { EditProfileGroupModalComponent } = window['nodeRequire']('tabby-settings')

        const modal = this.ngbModal.open(EditProfileGroupModalComponent, { size: 'lg' })
        modal.componentInstance.group = group
        modal.componentInstance.providers = this.profileProviders

        const result = await modal.result.catch(() => null)
        if (!result) {
            return null
        }

        if (result.provider) {
            return this.editProfileGroupDefaults(result.group, result.provider)
        }

        return result.group
    }

    private async editProfileGroupDefaults(group: any, provider: ProfileProvider<Profile>): Promise<any | null> {
        const { EditProfileModalComponent } = window['nodeRequire']('tabby-settings')

        const modal = this.ngbModal.open(EditProfileModalComponent, { size: 'lg' })
        const model = group.defaults?.[provider.id] ?? {}
        model.type = provider.id
        modal.componentInstance.partialProfile = { ...model }
        modal.componentInstance.profileProvider = provider
        modal.componentInstance.defaultsMode = 'group'

        const result = await modal.result.catch(() => null)
        if (result) {
            // Fully replace the defaults rather than merging into them
            for (const k in model) {
                delete model[k]
            }
            Object.assign(model, result)
            if (!group.defaults) {
                group.defaults = {}
            }
            group.defaults[provider.id] = model
        }

        // Back to the group modal, the way Tabby's settings tab loops
        return this.showProfileGroupEditModal(group)
    }

    async contextMenuMoveToGroup(): Promise<void> {
        const profile = this.contextMenuProfile
        this.contextMenuVisible = false

        if (!profile) {
            return
        }

        if (!profile.id) {
            await this.platform.showMessageBox({
                type: 'warning',
                message: this.translate.instant('This profile has no ID and cannot be moved from here. Please edit it in Settings -> Profiles.'),
                buttons: [this.translate.instant('OK')],
                defaultId: 0,
                cancelId: 0,
            })
            return
        }

        const groups = this.config.store.groups || []
        const options: SelectorOption<string>[] = [
            {
                name: this.translate.instant('Ungrouped'),
                description: profile.group ? undefined : this.translate.instant('(current)'),
                icon: 'fas fa-folder-open',
                result: '',
                weight: profile.group ? 1 : 0,
            },
            ...groups.map(g => ({
                name: g.name,
                description: g.id === profile.group ? this.translate.instant('(current)') : undefined,
                icon: 'fas fa-folder',
                result: g.id,
                weight: g.id === profile.group ? 0 : 1,
            })),
        ]

        const targetGroupId = await this.selector.show<string>(
            this.translate.instant('Move "{name}" to group', profile),
            options,
        ).catch(() => null)

        if (targetGroupId === null || targetGroupId === undefined) {
            return
        }

        if ((profile.group ?? '') === targetGroupId) {
            return
        }

        // Write through ProfilesService so the change lands on the stored profile
        const updated: any = deepClone(profile)
        if (targetGroupId) {
            updated.group = targetGroupId
        } else {
            delete updated.group
        }

        await (this.profiles as any).writeProfile(updated)
        await this.config.save()
        await this.refreshProfiles()
    }

    contextMenuLaunch(): void {
        if (this.contextMenuProfile) {
            this.launchProfile(this.contextMenuProfile)
        }
        this.contextMenuVisible = false
    }

    async contextMenuEdit(): Promise<void> {
        if (!this.contextMenuProfile) {
            this.contextMenuVisible = false
            return
        }

        const profileToEdit = this.contextMenuProfile
        this.contextMenuVisible = false

        // Built-in profiles do not live in config.store.profiles, so writeProfile
        // would find nothing and silently discard the edit. Tabby's own settings
        // tab makes them non-clickable for the same reason.
        if (profileToEdit.isBuiltin) {
            await this.platform.showMessageBox({
                type: 'warning',
                message: this.translate.instant('Built-in profiles cannot be edited. Duplicate it first to make your own copy.'),
                buttons: [this.translate.instant('OK')],
                defaultId: 0,
                cancelId: 0,
            })
            return
        }

        try {
            // Open Tabby's own profile edit modal directly, the same way
            // ProfilesSettingsTabComponent.editProfile does. Previously this
            // method opened the settings tab and tried to synthesise a click on
            // the matching row, which broke whenever Tabby's markup changed and
            // could target the wrong row when two profiles shared a name.
            const { EditProfileModalComponent } = window['nodeRequire']('tabby-settings')

            const provider = this.profiles.providerForProfile(profileToEdit)
            if (!provider) {
                console.error('SSH Sidebar: cannot edit a profile without a provider')
                return
            }

            const modal = this.ngbModal.open(EditProfileModalComponent, { size: 'lg' })
            modal.componentInstance.partialProfile = deepClone(profileToEdit)
            modal.componentInstance.profileProvider = provider

            const result = await modal.result.catch(() => null)
            if (!result) {
                return
            }

            result.type = provider.id
            await (this.profiles as any).writeProfile(result)
            await this.config.save()
            await this.refreshProfiles()
        } catch (error) {
            console.error('SSH Sidebar: failed to open the profile editor:', error)
            this.openProfilesSettingsTab()
        }
    }

    /**
     * Fallback for when the edit modal cannot be opened - surface Tabby's
     * profiles settings tab so the user can edit by hand.
     */
    private openProfilesSettingsTab(): void {
        try {
            const { SettingsTabComponent } = window['nodeRequire']('tabby-settings')
            const existing = this.app.tabs.find(tab => tab instanceof SettingsTabComponent)
            if (existing) {
                this.app.selectTab(existing)
                const settingsComponent = existing as any
                if (settingsComponent.activeTab !== 'profiles') {
                    settingsComponent.activeTab = 'profiles'
                }
            } else {
                this.app.openNewTabRaw({
                    type: SettingsTabComponent,
                    inputs: { activeTab: 'profiles' },
                })
            }
        } catch (error) {
            console.error('SSH Sidebar: could not open the profiles settings tab:', error)
        }
    }

    async contextMenuDuplicate(): Promise<void> {
        if (!this.contextMenuProfile) {
            this.contextMenuVisible = false
            return
        }

        const baseProfile: PartialProfile<Profile> = deepClone(this.contextMenuProfile)
        delete baseProfile.id
        baseProfile.name = this.translate.instant('{name} copy', this.contextMenuProfile)
        baseProfile.isBuiltin = false
        baseProfile.isTemplate = false

        this.config.store.profiles = this.config.store.profiles || []

        // The new profile MUST get an id. Tabby matches profiles by id when
        // editing (writeProfile), deleting (deleteProfile) and when listing them
        // in the profile selector, so an id-less profile is invisible in the
        // selector, and deleting or editing one silently hits every other
        // id-less profile as well.
        const profilesService = this.profiles as any
        if (profilesService.newProfile) {
            await profilesService.newProfile(baseProfile)
        } else {
            baseProfile.id = this.generateProfileId(baseProfile)
            this.config.store.profiles.push(baseProfile)
        }

        await this.config.save()

        // Refresh the profile list
        await this.refreshProfiles()

        this.contextMenuVisible = false
    }

    contextMenuCopySSHCommand(): void {
        if (!this.contextMenuProfile) {
            this.contextMenuVisible = false
            return
        }

        const profile = this.contextMenuProfile
        const user = profile.options?.user || 'root'
        const host = profile.options?.host || 'unknown'
        const port = profile.options?.port || 22

        let command = `ssh ${user}@${host}`
        if (port !== 22) {
            command += ` -p ${port}`
        }

        // Copy to clipboard
        this.platform.setClipboard({ text: command })

        this.contextMenuVisible = false
    }

    contextMenuBlacklist(): void {
        if (this.contextMenuProfile && this.contextMenuProfile.id) {
            this.config.store.profileBlacklist = [...this.config.store.profileBlacklist, this.contextMenuProfile.id]
            this.config.save()
        }
        this.contextMenuVisible = false
    }

    contextMenuUnblacklist(): void {
        if (this.contextMenuProfile && this.contextMenuProfile.id) {
            this.config.store.profileBlacklist = this.config.store.profileBlacklist.filter(x => x !== this.contextMenuProfile!.id)
            this.config.save()
        }
        this.contextMenuVisible = false
    }

    async contextMenuDelete(): Promise<void> {
        if (!this.contextMenuProfile || this.contextMenuProfile.isBuiltin) {
            this.contextMenuVisible = false
            return
        }

        const profileToDelete = this.contextMenuProfile

        // Deleting matches on id, so an id-less profile would take every other
        // id-less profile down with it. Refuse rather than destroy data.
        if (!profileToDelete.id) {
            this.contextMenuVisible = false
            await this.platform.showMessageBox({
                type: 'warning',
                message: this.translate.instant('This profile has no ID and cannot be safely deleted from here. Please delete it in Settings -> Profiles.'),
                buttons: [this.translate.instant('OK')],
                defaultId: 0,
                cancelId: 0,
            })
            return
        }

        const result = await this.platform.showMessageBox({
            type: 'warning',
            message: this.translate.instant('Delete "{name}"?', profileToDelete),
            buttons: [
                this.translate.instant('Delete'),
                this.translate.instant('Cancel'),
            ],
            defaultId: 1,
            cancelId: 1,
        })

        if (result.response === 0) {
            // Delegate to Tabby so the provider's own cleanup runs (for SSH that
            // removes the saved password from the keychain) and so the profile's
            // hotkey entry is dropped too.
            const profilesService = this.profiles as any
            if (profilesService.deleteProfile) {
                await profilesService.deleteProfile(profileToDelete)
            } else {
                this.config.store.profiles = this.config.store.profiles.filter(p => p.id !== profileToDelete.id)
            }
            await this.config.save()

            // Refresh the profile list
            await this.refreshProfiles()
        }

        this.contextMenuVisible = false
    }

    async contextMenuPin(): Promise<void> {
        if (!this.contextMenuProfile || !this.contextMenuProfile.id) {
            this.contextMenuVisible = false
            return
        }

        // Add to pinned profiles
        if (!this.pinnedProfiles.includes(this.contextMenuProfile.id)) {
            this.pinnedProfiles.push(this.contextMenuProfile.id)
            this.savePinnedProfiles()
            await this.refreshProfileGroups()
        }

        this.contextMenuVisible = false
    }

    async contextMenuUnpin(): Promise<void> {
        if (!this.contextMenuProfile || !this.contextMenuProfile.id) {
            this.contextMenuVisible = false
            return
        }

        // Remove from pinned profiles
        this.pinnedProfiles = this.pinnedProfiles.filter(id => id !== this.contextMenuProfile!.id)
        this.savePinnedProfiles()
        await this.refreshProfileGroups()

        this.contextMenuVisible = false
    }

    isProfilePinned(profile: PartialProfile<SSHProfile>): boolean {
        return profile.id ? this.pinnedProfiles.includes(profile.id) : false
    }

    private savePinnedProfiles(): void {
        const pluginConfig = this.config.store.pluginConfig?.['ssh-sidebar'] || {}
        pluginConfig.pinnedProfiles = this.pinnedProfiles
        if (!this.config.store.pluginConfig) {
            this.config.store.pluginConfig = {}
        }
        this.config.store.pluginConfig['ssh-sidebar'] = pluginConfig
        this.config.save()
    }

    private loadPinnedProfiles(): void {
        const pluginConfig = this.config.store.pluginConfig?.['ssh-sidebar'] || {}
        this.pinnedProfiles = pluginConfig.pinnedProfiles || []
        this.favoriteGroups = pluginConfig.favoriteGroups || []
        this.keepExpandedGroups = pluginConfig.keepExpandedGroups || []
    }

    /** Both group preferences live in pluginConfig so they travel with the config. */
    private saveGroupPreferences(): void {
        const pluginConfig = this.config.store.pluginConfig?.['ssh-sidebar'] || {}
        pluginConfig.favoriteGroups = this.favoriteGroups
        pluginConfig.keepExpandedGroups = this.keepExpandedGroups
        if (!this.config.store.pluginConfig) {
            this.config.store.pluginConfig = {}
        }
        this.config.store.pluginConfig['ssh-sidebar'] = pluginConfig
        this.config.save()
    }

    isFavoriteGroup(group: ProfileGroup): boolean {
        return this.favoriteGroups.includes(group.id)
    }

    isKeptExpanded(group: ProfileGroup): boolean {
        return this.keepExpandedGroups.includes(group.id)
    }

    async contextMenuToggleFavoriteGroup(): Promise<void> {
        const group = this.contextMenuGroup
        this.contextMenuVisible = false
        if (!group) {
            return
        }
        this.favoriteGroups = this.isFavoriteGroup(group)
            ? this.favoriteGroups.filter(id => id !== group.id)
            : [...this.favoriteGroups, group.id]
        this.saveGroupPreferences()
        await this.refreshProfileGroups()
    }

    async contextMenuToggleKeepExpanded(): Promise<void> {
        const group = this.contextMenuGroup
        this.contextMenuVisible = false
        if (!group) {
            return
        }
        if (this.isKeptExpanded(group)) {
            this.keepExpandedGroups = this.keepExpandedGroups.filter(id => id !== group.id)
            this.sessionExpanded.delete(group.id)
        } else {
            this.keepExpandedGroups = [...this.keepExpandedGroups, group.id]
        }
        this.saveGroupPreferences()
        await this.refreshProfileGroups()
    }

}
