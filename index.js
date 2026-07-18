/**
 * Number of downloads to keep in flight at once.
 * @constant {number}
 */
const batchSize = 4;

/**
 * Performs a GET request to a specified URL.
 * This function is tailored for Procare's API, including authorization and custom headers.
 *
 * @async
 * @param {string} url - The URL to send the GET request to.
 * @returns {Promise<Object>} The response data in JSON format.
 */
const curl = async (url) => {

    // Retrieve user auth token from local storage
    var auth_token = JSON.parse(JSON.parse(localStorage["persist:kinderlime"]).currentUser).data.auth_token;

    // Modify the current host for API request
    let apiHost = location.host.replace('schools','api-school');

    // Execute fetch request with custom headers including authorization
    let response = await  fetch(url, {
        "headers": {
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.5",
            "Accept-Encoding": "gzip, deflate, br",
            "Authorization": "Bearer " + auth_token,
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "DNT": 1,
            "Host": apiHost,
            "Origin": location.origin,
            "Pragma": "no-cache",
            "Referer": location.origin,
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "no-cors",
            "Sec-Fetch-Site": "cross-site",
            "Sec-GPC": "1",
            "TE": "trailers",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:90.0) Gecko/20100101 Firefox/90.0"
        }
    })

    // Parse and return JSON response
    let data = await response.json();
    return data;
}


/**
 * Retrieves a list of children associated with the user.
 * @async
 * @returns {Promise<Array>} An array of children from the API.
 */
  const listChildren = async () => {

    // get the actual subdomain we need to use here
    let apiHost = location.host.replace('schools','api-school');

    // set up the actual URL to hit
    let url = `https://${apiHost}/api/web/parent/kids/`

    // get information from it
    let responseData = await curl(url);

    return responseData;

  }

/**
 * Recursively fetches child data for all pages.
 * @async
 * @param {string} childId - The child's ID.
 * @param {number} [page=1] - Page number for paginated data.
 * @param {string} [date_from="2000-01-01"] - Start date for the data.
 * @param {string} [date_to="2031-07-30"] - End date for the data.
 * @param {Array} [data=[]] - Array to accumulate results.
 * @returns {Promise<Array>} The complete dataset for the child.
 */
const extractChildData = async (childId, page, date_from, date_to, data) => {

    // Initialize page number if not provided
    if (!page) {
        page = 1;
    }

    // Set a default future end date if not provided
    if (!date_to) {
        date_to = "2031-07-30";
    }

    // Set a default past start date if not provided
    if (!date_from) {
        date_from = "2000-01-01";
    }

    // Modify the current host to form the API endpoint
    let apiHost = location.host.replace('schools', 'api-school');

    // Construct the URL for the API request
    let url = `https://${apiHost}/api/web/parent/daily_activities/?kid_id=${childId}&filters%5Bdaily_activity%5D%5Bdate_to%5D=${date_to}&filters%5Bdaily_activity%5D%5Bdate_from%5D=${date_from}&page=${page}`;

    // Make an API call using the constructed URL
    let info = await curl(url);

    // Check if there are activities returned for the current page
    if (info.daily_activities.length !== 0) {

        // Add the fetched activities to the accumulated data
        info = data.concat(info.daily_activities);
        document.querySelector("#marquee").innerText = `Collecting Info From Page ${page}`;
        console.log(info);
        page++;

        // Recursively call function for the next page
        return extractChildData(childId, page, date_from, date_to, info);
    } else {
        // Resolve the promise with the accumulated data when no more activities are found
        return new Promise((resolve, reject) => { resolve(data); });
    }
};

/**
 * Extracts file extension from a URL.
 * @param {string} url - URL to extract the file extension from.
 * @returns {string} The file extension.
 */
const getFileExtension = (url) => new URL(url).pathname.split('.').pop();

/**
 * Builds the on-disk filename for a media item the same way the original
 * script did, so it lines up with files that were already downloaded
 * through the browser's normal download flow (which silently swaps
 * filesystem-illegal characters like ":" for "_").
 * @param {string} url - The URL of the file (used to infer the extension).
 * @param {Object} metadata - Metadata object containing 'created_at' and 'id'.
 * @returns {string} The filename.
 */
const buildFilename = (url, metadata) => {
    let date_of = metadata.created_at.replace(/\..*$/, "").replace(/:/g, "_");
    let id = metadata.id;

    let extension = getFileExtension(url);
    if (extension.length > 5) {
        extension = "mpeg";
    }

    return `${date_of}_${id}.${extension}`;
};

/**
 * Checks whether a non-empty file already exists in the target directory.
 * @async
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} filename
 * @returns {Promise<boolean>}
 */
const fileAlreadySaved = async (dirHandle, filename) => {
    try {
        const fileHandle = await dirHandle.getFileHandle(filename);
        const file = await fileHandle.getFile();
        return file.size > 0;
    } catch (error) {
        return false;
    }
};

/**
 * Writes a Blob directly to a file in the target directory, streaming it
 * to disk rather than holding it in memory as part of a larger archive.
 * @async
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} filename
 * @param {Blob} blob
 */
const saveBlobToDir = async (dirHandle, filename, blob) => {
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
};

/**
 * Fetches a single media file and writes it straight to the chosen folder.
 * Skips files that are already present so re-running the extractor against
 * the same folder resumes instead of re-fetching everything. Unlike the
 * old `<a download>` approach, this never triggers a browser download
 * prompt, so it isn't subject to Chrome's "blocked multiple automatic
 * downloads" protection.
 * @async
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} url
 * @param {Object} metadata
 * @returns {Promise<{status: string, filename: string, id: string, url: string, error?: string}>}
 */
const fetchAndSave = async (dirHandle, url, metadata) => {
    const filename = buildFilename(url, metadata);
    const id = metadata.id;

    if (await fileAlreadySaved(dirHandle, filename)) {
        return { status: "skipped", filename, id, url };
    }

    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.statusText}`);

        const blob = await response.blob();
        await saveBlobToDir(dirHandle, filename, blob);

        return { status: "saved", filename, id, url };
    } catch (error) {
        console.error(`Error saving ${filename}:`, error);
        return { status: "failed", filename, id, url, error: String(error) };
    }
};

/**
 * Runs fetch/save tasks with a bounded number in flight at once, reporting
 * progress as each one settles.
 * @async
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {Array<Object>} tasks - activiable objects (photo/video metadata).
 * @param {number} batchSize - Max concurrent downloads.
 * @param {Function} [onProgress] - Called as (done, total, result) after each task settles.
 * @returns {Promise<Array>} Results for every task.
 */
const processInBatches = async (dirHandle, tasks, batchSize, onProgress) => {
    let active = [];
    let results = [];
    let done = 0;

    for (const task of tasks) {
        const taskURL = task.is_video ? task.video_file_url : task.main_url;

        const promise = fetchAndSave(dirHandle, taskURL, task).then(result => {
            active = active.filter(p => p !== promise);
            done++;
            if (onProgress) onProgress(done, tasks.length, result);
            return result;
        });

        active.push(promise);
        results.push(promise);

        if (active.length >= batchSize) {
            await Promise.race(active);
        }
    }

    return Promise.all(results);
};

/**
 * Main function to orchestrate the fetching, processing, and saving of
 * children's data. Interacts with the UI to provide feedback on progress.
 * @async
 * @returns {Promise<void>} A promise that resolves when the entire process is completed.
 */
const main = async () => {

    if (!window.showDirectoryPicker) {
        alert("This browser doesn't support the File System Access API (window.showDirectoryPicker), which this tool needs in order to save files straight to a folder. Please use a recent version of Chrome or Edge.");
        return;
    }

    // Ask up front which folder to save everything into. Requesting
    // "readwrite" here avoids a second permission prompt later. Point this
    // at a folder you've used before and already-downloaded files will be
    // skipped automatically.
    let dirHandle;
    try {
        dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    } catch (error) {
        // User cancelled the picker.
        return;
    }

    const startDate = document.querySelector("#start_date").value;
    const endDate = document.querySelector("#end_date").value;

    // Step 1: Retrieve list of children
    const children = await listChildren();

    // Step 2: Collect and compile data for each child
    document.querySelector("#marquee").innerText = "Collecting Data";

    let data = await Promise.all(
        children.kids.map(x => extractChildData(x.id, 1, startDate, endDate, []))
    );

    // Flatten the array to merge all children's data into a single array
    data = data.flat();

    const dateString = new Date().toISOString().replace(/:/g, "_");

    // Save the raw activity export into the chosen folder instead of
    // triggering a separate browser download.
    const jsonBlob = new Blob([JSON.stringify(data, null, "\t")], {
        type: "text/json;charset=utf8;"
    });
    await saveBlobToDir(dirHandle, `${dateString}_primrose.json`, jsonBlob);

    // Step 3: Filter events to include only photos and videos
    const multiMedia = data
        .filter(x => x.activity_type === "photo_activity" || x.activity_type === "video_activity")
        .map(x => x.activiable);

    document.querySelector("#marquee").innerText = `Saving ${multiMedia.length} files...`;

    // Step 4: Fetch and save multimedia content in batches, straight to disk
    const results = await processInBatches(dirHandle, multiMedia, batchSize, (done, total, result) => {
        document.querySelector("#marquee").innerText = `${done} / ${total} (${result.status})`;
    });

    const saved = results.filter(r => r.status === "saved");
    const skipped = results.filter(r => r.status === "skipped");
    const failed = results.filter(r => r.status === "failed");

    // If anything failed, write it out so it's easy to see what to retry
    // instead of silently ending up short again.
    if (failed.length > 0) {
        console.error("Failed downloads:", failed);
        const failuresBlob = new Blob([JSON.stringify(failed, null, "\t")], {
            type: "text/json;charset=utf8;"
        });
        await saveBlobToDir(dirHandle, `${dateString}_failures.json`, failuresBlob);
    }

    document.querySelector("#marquee").innerText = "DONE!";
    alert(
        `Done!\n\n` +
        `Saved: ${saved.length}\n` +
        `Already had (skipped): ${skipped.length}\n` +
        `Failed: ${failed.length}` +
        (failed.length ? `\n\nSee ${dateString}_failures.json in the folder for what to retry.` : "")
    );
};


document.querySelector("body").innerHTML = `

    <style>
        p{padding: 2.5px;}
        a{color: blue;}
        .section{
          margin-left: 0px;
        }

        .carer-dashboard__section {
            width: 100%;
            padding-right: 16px;
            background: #f4f4f4;
        }

    </style>


    <div id="root-app">
        <div class="app">
            <div class="app__inner">

                <!-- HEADER -->
                <header class="topbar"></header>

                <!-- MAIN SECTION -->
                <section class="section">
                    <div class="carer-dashboard">
                        <div class="carer-dashboard__section">
                            <div class="carer-dashboard__content">

                                <!-- PREAMBLE -->
                                <div style="text-align: center;">
                                    <h1 style="padding-top:15px;font-size:75px;color:grey;" data-bind="text: 'procare'">procare excavator</h1>

                                    <h3 style="padding-top:15px;font-size:25px;color:grey;margin-top: 25px; margin-bottom: 25px;">Questions, Comments, Concerns? <br />Feel Free to Contact me::</h3>

                                    <p>source code: <a href="https://github.com/JWally/procare-media-downloader">GitHub</a></p>
                                    <p>e-mail: <a href="mailto: justin@wolcott.io">justin@wolcott.io</a></p>
                                    <p>linkedin: <a href="https://www.linkedin.com/in/justinwwolcott/">https://www.linkedin.com/in/justinwwolcott/</a></p>
                                    <p>Clicking EXTRACT will ask you to choose a folder. Each photo/video is saved straight into it; if a file with that name is already there, it's left alone and not re-downloaded. Point this at the same folder every time to only fetch what's missing.</p>
                                </div>

                                <!-- FORM -->
                                <div style="text-align: center; margin-top: 30px; margin-bottom: 30px; height: reset;">
                                   <div style="justify-content: center;">
                                        <div class="form__row form--inline" style="justify-content: center;">
                                            <!-- START DATE -->
                                            <div class="form-date">
                                                <div class="datepicker__wrapper">
                                                    <div class="tooltip tooltip--left tooltip--no-arrow tooltip--white datepicker">
                                                        <div class="tooltip-trigger">
                                                          <input value="2022-01-01" type="date" id="start_date" style="border: none; height: 40px; font-size: large; border-radius: 10px; text-align: center;">
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <span class="form__row-gap">up to</span>
                                            <!-- END DATE -->
                                            <div class="form-date">
                                                <div class="datepicker__wrapper">
                                                    <div class="tooltip tooltip--left tooltip--no-arrow tooltip--white datepicker">
                                                        <div class="tooltip-trigger">
                                                          <input value="2099-12-31" type="date" id="end_date" style="border: none; height: 40px; border-radius: 10px; font-size: large; text-align: center">
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <a class="button carer-dashboard__button--pay" style="width:20%; margin-left: 10px; display: table;" id="start-the-reactor-quaide">
                                              <span style="display: table-cell; vertical-align: middle; font-size: 25px;">EXTRACT</span>
                                            </a>
                                        </div>
                                   </div>
                                </div>
                                <div style="text-align: center;">
                                    <h1 style="padding-top:15px;font-size:75px;color:red;" id="marquee">- - - </h1>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
            </div>
        </app>
    </div>
`;

// Wired up here instead of via an inline onclick="" attribute: when this
// script is loaded indirectly (e.g. a bookmarklet doing fetch().then(eval)),
// top-level const/let bindings like `main` aren't visible to inline HTML
// event handlers, even though the function is defined correctly. Attaching
// the listener directly closes over `main` instead of looking it up by name.
document.querySelector("#start-the-reactor-quaide").addEventListener("click", main);
