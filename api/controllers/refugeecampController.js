var log4js = require('log4js');
var logger = log4js.getLogger();
var con = require('../common/databaseAzure.js');
const { BlobServiceClient, StorageSharedKeyCredential, newPipeline } = require('@azure/storage-blob');
const { v1: uuidv1} = require('uuid');
var path = require("path");
const { Request, TYPES } = require('tedious');
const http_request = require('request');
const msRest = require("@azure/ms-rest-js");
const Face = require("@azure/cognitiveservices-face");
const uuid = require("uuid/v4");

logger.level = 'debug';

const containerName1 = 'image-container1';
const multer = require('multer');
const inMemoryStorage = multer.memoryStorage();
const uploadStrategy = multer({ storage: inMemoryStorage }).single('image');
const getStream = require('into-stream'); 
const { rejects } = require('assert');
const { resolve } = require('path/posix');
const { request } = require('http');
const { json } = require('body-parser');
const containerName2 = 'image-container2';
const ONE_MEGABYTE = 1024 * 1024;
const uploadOptions = { bufferSize: 4 * ONE_MEGABYTE, maxBuffers: 20 };

const AZURE_STORAGE_ACCOUNT_NAME = 'refugeeimages';
//const AZURE_STORAGE_ACCOUNT_ACCESS_KEY = 'secret-key'; // Replace with your actual access key

const AZURE_FACE_KEY = 'fbfb58b5f1174f87965c7bab99651eb7';
const AZURE_FACE_ENDPOINT = 'https://hackhumanityface.cognitiveservices.azure.com/';

const sharedKeyCredential = new StorageSharedKeyCredential(
    //process.env.AZURE_STORAGE_ACCOUNT_NAME,
    //process.env.AZURE_STORAGE_ACCOUNT_ACCESS_KEY);
    AZURE_STORAGE_ACCOUNT_NAME,
    AZURE_STORAGE_ACCOUNT_ACCESS_KEY);
  const pipeline = newPipeline(sharedKeyCredential);

const getBlobName = originalName => {
    const identifier = Math.random().toString().replace(/0\./, '');
    return `${identifier}-${originalName}`;
};

const blobServiceClient = new BlobServiceClient(
    `https://${AZURE_STORAGE_ACCOUNT_NAME}.blob.core.windows.net`,
    pipeline
);

const credentials = new msRest.ApiKeyCredentials({ inHeader: { 'Ocp-Apim-Subscription-Key': AZURE_FACE_KEY } });
const client = new Face.FaceClient(credentials, AZURE_FACE_ENDPOINT);
    
const image_base_url = 'https://refugeeimages.blob.core.windows.net/';
const person_group_id = uuid();


exports.get_images = async function(req, res) {
    let camp_id = req.params.camp_id;
    //const AZURE_STORAGE_CONNECTION_STRING = process.env.AZURE_STORAGE_CONNECTION_STRING;
    //const AZURE_STORAGE_CONNECTION_STRING = 'connection-string';
    res.setHeader('Access-Control-Allow-Origin','*');

    // Create the BlobServiceClient object which will be used to create a container client
    const blobServiceClient = BlobServiceClient.fromConnectionString(AZURE_STORAGE_CONNECTION_STRING);
    const containerName = 'image-container1';

    // Get a reference to a container
    const containerClient = blobServiceClient.getContainerClient(containerName);

    console.log('\nListing blobs...');

    // List the blob(s) in the container.
    //for await (const blob of containerClient.listBlobsFlat()) {
    //    console.log('\t', blob.name);
    //}

    let blobs = [];
    for await (const blob of containerClient.listBlobsFlat()) {
        console.log('\t', blob.name);
        blobs.push(blob.name);
    }
    res.send(blobs);
}

exports.identify_face = async function(req, res){
    
    var dateLocal = (new Date ((new Date((new Date(new Date())).toISOString() )).getTime() -
    ((new Date()).getTimezoneOffset()*60000))).toISOString().slice(0, 19).replace('T', ' ');
    var dateForFile = dateLocal.replace(/:/g, '').replace(/ /g, '').replace(/-/g, '');
    var filename = path.join("rfg-" + dateForFile + ".jpg")

    let name = req.body.name;
    let country = req.body.country;
    let image = req.file.buffer;
    
    let promise = saveImage(image, filename);
    promise.then(function(data, err){
        if (err) {
            console.log("Error saving Image to DB: " + err);
        }
        saved_image_file = data;
        if (saved_image_file){
            saveToDatabase(name, country, dateLocal);
        }
        IdentifyInPersonGroup(saved_image_file);
    })
    
    // do the face identify stuff here
    
    //res.send(imaged_saved);
    res.send('image saved');
}

// url path: https://refugeeimages.blob.core.windows.net/image-container2/<imagename>
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}


// Find matches for face
async function IdentifyInPersonGroup(image_to_find) {
    console.log("========IDENTIFY FACES========");
    console.log();

    // Create a dictionary for all your images, grouping similar ones under the same key.
    const person_dictionary = {
        "pexels-alexander-dummer-1912868": ["pexels-alexander-dummer-1912868.jpg"] , 
        "pexels-bess-hamiti-35537":  ["pexels-bess-hamiti-35537.jpg"],
        "pexels-bruna-saito-1805843" : ["pexels-bruna-saito-1805843.jpg"], 
        "pexels-kelvin-octa-1096147": ["pexels-kelvin-octa-1096147.jpg"],    
        "pexels-luna-lovegood-1104007": ["pexels-luna-lovegood-1104007.jpg"],
        "pexels-nappy-1068209": ["pexels-nappy-1068209.jpg"]
    };

    // A group photo that includes some of the persons you seek to identify from your dictionary.
    let source_image_file_name = image_to_find;

    // Create a person group. 
    console.log("Creating a person group with ID: " + person_group_id);
    //await client.personGroup.create(person_group_id, { name : person_group_id, recognitionModel : "recognition_04" });
    //let promise = create_person_group(); 
    //promise.then(function(data,err){
    //     if (err){
    //         console.log("Error creating person group: " + err)
    //     }
    //     console.log("Person group created: " + data)
    // })
    await createPersonGroup();
    await AddFacesToPersonGroup(person_dictionary, person_group_id);

    // Start to train the person group.
    console.log();
    console.log("Training person group: " + person_group_id + ".");
    await client.personGroup.train(person_group_id);

    await WaitForPersonGroupTraining(person_group_id);
    console.log();

    // Detect faces from source image url and only take those with sufficient quality for recognition.
    let face_ids = (await DetectFaceRecognize(image_base_url + source_image_file_name)).map (face => face.faceId);
    // Identify the faces in a person group.
    let results = await client.face.identify(face_ids, { personGroupId : person_group_id});
    await Promise.all (results.map (async function (result) {
        let person = await client.personGroupPerson.get(person_group_id, result.candidates[0].personId);
        console.log("Person: " + person.name + " is identified for face in: " + source_image_file_name + " with ID: " + result.faceId + ". Confidence: " + result.candidates[0].confidence + ".");
    }));
    console.log();
}


async function AddFacesToPersonGroup(person_dictionary, person_group_id) {
    console.log ("Adding faces to person group...");
    // The similar faces will be grouped into a single person group person.
    
    await Promise.all (Object.keys(person_dictionary).map (async function (key) {
        const value = person_dictionary[key];

        // Wait briefly so we do not exceed rate limits.
        await sleep (1000);

        let person = await client.personGroupPerson.create(person_group_id, { name : key });
        console.log("Create a person group person: " + key + ".");

        // Add faces to the person group person.
        await Promise.all (value.map (async function (similar_image) {
            // Check if the image is of sufficent quality for recognition.
            let sufficientQuality = true;
            let detected_faces = await client.face.detectWithUrl(image_base_url + similar_image,
                {
                    returnFaceAttributes: ["QualityForRecognition"],
                    detectionModel: "detection_03",
                    recognitionModel: "recognition_03"
                });
            detected_faces.forEach(detected_face => {
                if (detected_face.faceAttributes.qualityForRecognition != 'high'){
                    sufficientQuality = false;
                }
            });

            // Quality is sufficent, add to group.
            if (sufficientQuality){
                console.log("Add face to the person group person: (" + key + ") from image: " + similar_image + ".");
                await client.personGroupPerson.addFaceFromUrl(person_group_id, person.personId, image_base_url + similar_image);
            }
        }));
    }));

    console.log ("Done adding faces to person group.");
}

async function WaitForPersonGroupTraining(person_group_id) {
    // Wait so we do not exceed rate limits.
    console.log ("Waiting 10 seconds...");
    await sleep (10000);
    let result = await client.personGroup.getTrainingStatus(person_group_id);
    console.log("Training status: " + result.status + ".");
    if (result.status !== "succeeded") {
        await WaitForPersonGroupTraining(person_group_id);
    }
}

// FACE DETECTION METHODS
async function DetectFaceExtract() {
    console.log("========DETECT FACES========");
    console.log();

    // Create a list of images
    const image_file_names = [
        "pexels-alexander-dummer-1912868.jpg",    
        "pexels-bess-hamiti-35537.jpg", 
        "pexels-bruna-saito-1805843.jpg", 
        "pexels-kelvin-octa-1096147.jpg",    
        "pexels-luna-lovegood-1104007.jpg",
        "pexels-nappy-1068209.jpg"     
    ];

// NOTE await does not work properly in for, forEach, and while loops. Use Array.map and Promise.all instead.
    await Promise.all (image_file_names.map (async function (image_file_name) {
        let detected_faces = await client.face.detectWithUrl(image_base_url + "image-container1/" + image_file_name,
            {
                returnFaceAttributes: ["Accessories","Age","Blur","Emotion","Exposure","FacialHair","Glasses","Hair","HeadPose","Makeup","Noise","Occlusion","Smile","QualityForRecognition"],
                // We specify detection model 1 because we are retrieving attributes.
                detectionModel: "detection_01",
                recognitionModel: "recognition_03"
            });
        console.log (detected_faces.length + " face(s) detected from image " + image_file_name + ".");
        console.log("Face attributes for face(s) in " + image_file_name + ":");

        // Parse and print all attributes of each detected face.
        detected_faces.forEach (async function (face) {
            // Get the bounding box of the face
            console.log("Bounding box:\n  Left: " + face.faceRectangle.left + "\n  Top: " + face.faceRectangle.top + "\n  Width: " + face.faceRectangle.width + "\n  Height: " + face.faceRectangle.height);

            // Get the accessories of the face
            let accessories = face.faceAttributes.accessories.join();
            if (0 === accessories.length) {
                console.log ("No accessories detected.");
            }
            else {
                console.log ("Accessories: " + accessories);
            }

            // Get face other attributes
            console.log("Age: " + face.faceAttributes.age);
            console.log("Blur: " + face.faceAttributes.blur.blurLevel);

            // Get emotion on the face
            let emotions = "";
            let emotion_threshold = 0.0;
            if (face.faceAttributes.emotion.anger > emotion_threshold) { emotions += "anger, "; }
            if (face.faceAttributes.emotion.contempt > emotion_threshold) { emotions += "contempt, "; }
            if (face.faceAttributes.emotion.disgust > emotion_threshold) { emotions +=  "disgust, "; }
            if (face.faceAttributes.emotion.fear > emotion_threshold) { emotions +=  "fear, "; }
            if (face.faceAttributes.emotion.happiness > emotion_threshold) { emotions +=  "happiness, "; }
            if (face.faceAttributes.emotion.neutral > emotion_threshold) { emotions +=  "neutral, "; }
            if (face.faceAttributes.emotion.sadness > emotion_threshold) { emotions +=  "sadness, "; }
            if (face.faceAttributes.emotion.surprise > emotion_threshold) { emotions +=  "surprise, "; }
            if (emotions.length > 0) {
                console.log ("Emotions: " + emotions.slice (0, -2));
            }
            else {
                console.log ("No emotions detected.");
            }
            
            // Get more face attributes
            console.log("Exposure: " + face.faceAttributes.exposure.exposureLevel);
            if (face.faceAttributes.facialHair.moustache + face.faceAttributes.facialHair.beard + face.faceAttributes.facialHair.sideburns > 0) {
                console.log("FacialHair: Yes");
            }
            else {
                console.log("FacialHair: No");
            }
            console.log("Glasses: " + face.faceAttributes.glasses);

            // Get hair color
            var color = "";
            if (face.faceAttributes.hair.hairColor.length === 0) {
                if (face.faceAttributes.hair.invisible) { color = "Invisible"; } else { color = "Bald"; }
            }
            else {
                color = "Unknown";
                var highest_confidence = 0.0;
                face.faceAttributes.hair.hairColor.forEach (function (hair_color) {
                    if (hair_color.confidence > highest_confidence) {
                        highest_confidence = hair_color.confidence;
                        color = hair_color.color;
                    }
                });
            }
            console.log("Hair: " + color);

            // Get more attributes
            console.log("Head pose:");
            console.log("  Pitch: " + face.faceAttributes.headPose.pitch);
            console.log("  Roll: " + face.faceAttributes.headPose.roll);
            console.log("  Yaw: " + face.faceAttributes.headPose.yaw);
 
            console.log("Makeup: " + ((face.faceAttributes.makeup.eyeMakeup || face.faceAttributes.makeup.lipMakeup) ? "Yes" : "No"));
            console.log("Noise: " + face.faceAttributes.noise.noiseLevel);

            console.log("Occlusion:");
            console.log("  Eye occluded: " + (face.faceAttributes.occlusion.eyeOccluded ? "Yes" : "No"));
            console.log("  Forehead occluded: " + (face.faceAttributes.occlusion.foreheadOccluded ? "Yes" : "No"));
            console.log("  Mouth occluded: " + (face.faceAttributes.occlusion.mouthOccluded ? "Yes" : "No"));

            console.log("Smile: " + face.faceAttributes.smile);

            console.log("QualityForRecognition: " + face.faceAttributes.qualityForRecognition)
            console.log();
        });
    }));
}


saveToDatabase = function(name, country, dateLocal) {

    if (saved_image_file){
        let image_path = 'https://refugeeimages.blob.core.windows.net/image-container2/' + saved_image_file;
        let sql = "insert into refugee_missing (name, country, image_path, date_submitted) values (@name, @country, @image, @date_submitted)";
        var request = new Request(sql, function(err){
            if (err){
                throw err;
            }
        });
        request.addParameter('name', TYPES.VarChar, name);
        request.addParameter('country', TYPES.VarChar, country);
        request.addParameter('image', TYPES.VarChar, image_path);
        request.addParameter('date_submitted', TYPES.VarChar, dateLocal);
                        
        con.execSql(request);
        return true;
    }
    
}

saveImage = async function(image, filename){ 
    const blobName = getBlobName(filename);
    const stream = getStream(image);
    const containerClient = blobServiceClient.getContainerClient(containerName2);;
    const blockBlobClient = containerClient.getBlockBlobClient(blobName);

    try {
        await blockBlobClient.uploadStream(stream,
            uploadOptions.bufferSize, uploadOptions.maxBuffers,
            { blobHTTPHeaders: { blobContentType: "image/jpeg" } });
        return blobName;
    } catch (err) {
        throw err ;
    }
}


async function FindSimilar(source_image) {
    console.log("========FIND SIMILAR========");
    console.log();

    source_image_file_name = source_image;
    const target_image_file_names = [
        "pexels-alexander-dummer-1912868.jpg",    
        "pexels-bess-hamiti-35537.jpg", 
        "pexels-bruna-saito-1805843.jpg", 
        "pexels-kelvin-octa-1096147.jpg",    
        "pexels-luna-lovegood-1104007.jpg",
        "pexels-nappy-1068209.jpg"   
    ];

    let target_face_ids = (await Promise.all (target_image_file_names.map (async function (target_image_file_name) {
        // Detect faces from target image url.
        var faces = await DetectFaceRecognize(image_base_url + "image-container1/" + target_image_file_name);
        console.log(faces.length + " face(s) detected from image: " +  target_image_file_name + ".");
        return faces.map (function (face) { return face.faceId });;
    }))).flat();

    // Detect faces from source image url.
    let detected_faces = await DetectFaceRecognize(image_base_url + "image-container2/" + source_image_file_name);

    // Find a similar face(s) in the list of IDs. Comparing only the first in list for testing purposes.
    let results = await client.face.findSimilar(detected_faces[0].faceId, { faceIds : target_face_ids });
    results.forEach (function (result) {
        console.log("Faces from: " + source_image_file_name + " and ID: " + result.faceId + " are similar with confidence: " + result.confidence + ".");
    });
    console.log();
}

async function DetectFaceRecognize(url) {
    // Detect faces from image URL. Since only recognizing, use the recognition model 4.
    // We use detection model 3 because we are only retrieving the qualityForRecognition attribute.
    // Result faces with quality for recognition lower than "medium" are filtered out.
    let detected_faces = await client.face.detectWithUrl(url,
        {
            detectionModel: "detection_03",
            recognitionModel: "recognition_04",
            returnFaceAttributes: ["QualityForRecognition"]
        });
    return detected_faces.filter(face => face.faceAttributes.qualityForRecognition == 'high' || face.faceAttributes.qualityForRecognition == 'medium');
}

retrieve_images = async function() {
    //let camp_id = req.params.camp_id;
    //const AZURE_STORAGE_CONNECTION_STRING = process.env.AZURE_STORAGE_CONNECTION_STRING;
    //const AZURE_STORAGE_CONNECTION_STRING = 'connection-string';
    //res.setHeader('Access-Control-Allow-Origin','*');

    // Create the BlobServiceClient object which will be used to create a container client
    const blobServiceClient = BlobServiceClient.fromConnectionString(AZURE_STORAGE_CONNECTION_STRING);
    const containerName = 'image-container1';

    // Get a reference to a container
    const containerClient = blobServiceClient.getContainerClient(containerName);

    console.log('\nListing blobs...');

    // List the blob(s) in the container.
    let blobs = [];
    for await (const blob of containerClient.listBlobsFlat()) {
        console.log('\t', blob.name);
        blobs.push(blob.name);
    }
    return blobs;
}

async function createPersonGroup() {
    const uriBase = 'https://hackhumanityface.cognitiveservices.azure.com/face/v1.0/persongroups/';
    const params = { 'persongroupId': 'group1'}

    const options = {
        url: uriBase + params.persongroupId,
        method: 'PUT',
        body: {"name": "group2", "userData": "user-provided data attached to", "recognitionModel": "recognition_04"},
        headers: {
            'Content-Type': 'application/json',
            'Ocp-Apim-Subscription-Key': AZURE_FACE_KEY
        }
    }

    let promise = new Promise((resolve, reject) => {
        request(options, function(err, res, body){
            if (err) {
                console.log('Error: ', err);
                return;
            }
            if (body == ""){
                body = "[]";
            }
            let jsonResponse = JSON.stringify(JSON.parse(body), null, '  ');
            console.log('JSON Response\n');
            console.log(jsonResponse);
            console.log(res.body);
        })
    });   
    let result = await promise;
    return result; 
}

