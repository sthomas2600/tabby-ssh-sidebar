import { ConfigProvider } from 'tabby-core'

/**
 * Declares this plugin's settings so Tabby will actually persist them.
 *
 * ConfigService.store is a ConfigProxy, and the proxy only defines accessors for
 * keys present in the merged defaults. Writing to an undeclared key sets a plain
 * property on the proxy object rather than on the backing store, so save() never
 * sees it: the write looks like it worked and is gone on restart.
 *
 * The plugin previously kept everything under an undeclared `pluginConfig` key,
 * which is why favourites, kept-expanded groups, pinned profiles and the sidebar's
 * own visibility were never retained.
 */
export class SSHSidebarConfigProvider extends ConfigProvider {
    defaults = {
        sshSidebar: {
            /** Whether the toolbar button is offered at all */
            showInToolbar: true,
            /** Whether the sidebar panel is showing */
            sidebarVisible: true,
            /** Whether the panel is collapsed in place */
            sidebarCollapsed: false,
            /** Profile ids pinned to the Favorites group */
            pinnedProfiles: [] as string[],
            /** Group ids pinned to the top of the list */
            favoriteGroups: [] as string[],
            /** Group ids that stay open across restarts */
            keepExpandedGroups: [] as string[],
        },
    }
}
