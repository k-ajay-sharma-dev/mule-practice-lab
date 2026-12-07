// When Studio runs inside the Platform Lab console it has a host: the platform state of the lab. The host gives Studio
// the APIs published in Exchange (File > Import) and takes back what Studio changes: the files of the project, the API
// Autodiscovery element and Commit and push. Standalone, there is no host and all of this is hidden.
//
//   host = {
//     assets: [{ assetId, name, version }]   the APIs published in Exchange
//     importApi(assetId)                     File > Import > API specification from Exchange
//     commit()                               Project > Team > Commit and Push
//     jar: string | null                     the jar the pipeline built from the last commit
//     onFiles(files)                         Studio changed a file
//   }
import { createContext, useContext } from 'react'

export const HostCtx = createContext(null)
export const useHost = () => useContext(HostCtx)

// { node, focus } of the task a page shows inside the Studio it embeds, or null
export const TaskPanelCtx = createContext(null)
