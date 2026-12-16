# Song search and usage rights

Research date: 2026-12-16. This is product research, not legal advice; rights and contractual terms depend on jurisdiction and use.

## Findings

- YouTube API developer policies prohibit downloading or storing audiovisual content without prior written approval and prohibit separating, isolating, or modifying audio or video components of YouTube audiovisual content made available in connection with the API. A search result or embedded player does not grant access to audio for vocal isolation. [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies/)
- Spotify's developer policy restricts mixing or overlapping Spotify content with other audio. Spotify access should not be assumed to permit an app to extract, transform, or mix its catalog for this use; assess the actual integration and current terms with Spotify. [Spotify developer policy](https://developer.spotify.com/policy)
- US copyright law distinguishes the musical composition from the sound recording. Rights for one do not automatically cover the other; permission, a license, public-domain status or an applicable exception must be evaluated for each work and intended use. [US Copyright Office](https://www.copyright.gov/music-modernization/sound-recordings-vs-musical-works.pdf), [Copyright Office guide](https://www.copyright.gov/history/copyright-exhibit/artifacts/)

## Implications and next steps

Investigate direct licensing or a catalog whose agreements expressly cover ingestion, separation, pitch analysis, storage, streaming, territories, and the intended audience. User uploads are a separate workflow and do not by themselves establish that the service has permission for every operation. Obtain jurisdiction-specific legal advice on uploads, retention, takedowns, and launch terms. Do not commit to a streaming-provider integration until both access to processable audio and contractual permission are confirmed.